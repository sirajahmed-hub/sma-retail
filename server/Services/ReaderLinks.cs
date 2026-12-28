using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;

namespace SmaRetail.Services;

/// <param name="Kind">connecting, on or problem.</param>
/// <param name="Missing">The antennas in use that nothing is connected to.</param>
/// <param name="Plugged">All sockets that have an antenna, used or not.</param>
public sealed record ReaderState(string Kind, string Text, int[]? Missing = null, int[]? Plugged = null);

/// <summary>
/// Keeps a line open to every D2184B that has an address, reads its tags and passes them on, as if the reader had sent them itself.
/// A reader that is switched off or unplugged is tried again until it answers.
/// </summary>
public sealed class ReaderLinks(IServiceScopeFactory scopes, RfidFeed feed, ILogger<ReaderLinks> log, TimeProvider clock) : BackgroundService
{
    /// <param name="Plan">What each antenna does, in one line, so that a change of any of it is noticed.</param>
    private sealed record Link(Guid Id, string Name, string Address, int Siren, int? Beep, string Plan)
    {
        public required List<Spot> Spots { get; init; }
        public bool Equals(Link? o) => o is not null && (Id, Name, Address, Siren, Beep, Plan) == (o.Id, o.Name, o.Address, o.Siren, o.Beep, o.Plan);
        public override int GetHashCode() => (Id, Name, Address, Siren, Beep, Plan).GetHashCode();
    }
    /// <summary>How long a shelf reader must miss a tag before the piece counts as taken. A tag is easily missed for a moment when someone stands before it.</summary>
    public static readonly TimeSpan Taken = TimeSpan.FromSeconds(20);
    /// <summary>The siren setting that means ports 3 and 4 together, such as a lamp on one and a siren on the other.</summary>
    public const int BothPorts = 34;
    public static int[] Ports(int siren) => siren switch { 0 => [], BothPorts => [3, 4], _ => [siren] };
    private static readonly TimeSpan Sounding = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan Pause = TimeSpan.FromMilliseconds(50), Beat = TimeSpan.FromSeconds(30), LongestWait = TimeSpan.FromSeconds(20);

    private readonly ConcurrentDictionary<Guid, ReaderState> _states = new();
    private readonly ConcurrentDictionary<Guid, bool> _ring = new();
    /// <summary>The beep each reader was given. It keeps it by itself, and writing it again at every new connection would wear its memory.</summary>
    private readonly ConcurrentDictionary<Guid, int> _beeps = new();
    /// <summary>The addresses of the readers that were given a power for a while. They have to be told again what to keep.</summary>
    private readonly ConcurrentDictionary<string, bool> _forNow = new();
    private readonly SemaphoreSlim _look = new(0, 1);

    public ReaderState? State(Guid reader) => _states.GetValueOrDefault(reader);

    /// <summary>Sounds the siren once, to try it. The reader talks to one program at a time, so it goes over the line that is open already.</summary>
    public void Ring(Guid reader) => _ring[reader] = true;

    /// <summary>Call after a reader was added or changed, so nobody waits for the next look.</summary>
    public void Changed() { try { _look.Release(); } catch (SemaphoreFullException) { } }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        var running = new Dictionary<Guid, (Link Link, CancellationTokenSource Stop, Task Work)>();
        try
        {
            while (!stop.IsCancellationRequested)
            {
                try
                {
                    var wanted = await Wanted(stop);
                    foreach (var (id, r) in running.ToList())
                    {
                        if (wanted.TryGetValue(id, out var same) && same == r.Link) continue;
                        await r.Stop.CancelAsync();
                        await r.Work; // a reader takes one connection at a time, so the old one goes first
                        r.Stop.Dispose();
                        running.Remove(id);
                        _states.TryRemove(id, out _);
                    }
                    foreach (var (id, link) in wanted)
                    {
                        if (running.ContainsKey(id)) continue;
                        var own = CancellationTokenSource.CreateLinkedTokenSource(stop);
                        running[id] = (link, own, Task.Run(() => Run(link, own.Token), CancellationToken.None));
                    }
                }
                catch (Exception e) when (e is not OperationCanceledException) { log.LogError(e, "The list of RFID readers could not be read"); }
                await _look.WaitAsync(Beat, stop);
            }
        }
        catch (OperationCanceledException) { }
        await Task.WhenAll(running.Values.Select(r => r.Work));
    }

    private async Task<Dictionary<Guid, Link>> Wanted(CancellationToken stop)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<Db>();
        return (await Spot.Of(db, db.RfidReaders.Where(r => r.Active && r.Address != ""))).GroupBy(x => x.Reader.Id).ToDictionary(g => g.Key, g =>
        {
            var (r, spots) = (g.First().Reader, g.Select(x => x.Spot).ToList());
            return new Link(r.Id, r.Name, r.Address, r.Siren, r.Beep, string.Join(' ', spots)) { Spots = spots };
        });
    }

    private async Task Run(Link link, CancellationToken stop)
    {
        var wait = TimeSpan.FromSeconds(1);
        _states[link.Id] = new("connecting", "Connecting…");
        while (!stop.IsCancellationRequested)
        {
            try
            {
                using var reader = await D2184Reader.Connect(link.Address, stop);
                var firmware = await reader.Firmware(stop);
                log.LogInformation("RFID reader {Name} is connected at {Address}, firmware {Firmware}", link.Name, link.Address, firmware);
                wait = TimeSpan.FromSeconds(1);
                if (link.Beep is { } beep && (!_beeps.TryGetValue(link.Id, out var given) || given != beep))
                    try { await reader.Beep(beep, stop); _beeps[link.Id] = beep; }
                    catch (ReaderProblem e) { log.LogWarning("The beep of RFID reader {Name} could not be set: {Problem}", link.Name, e.Message); }
                await ReadOn(reader, link, firmware, stop);
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { return; }
            catch (Exception e)
            {
                var text = e is ReaderProblem ? e.Message : "The reader could not be used. The server's log says why.";
                if (_states.GetValueOrDefault(link.Id)?.Text != text) log.LogWarning(e is ReaderProblem ? null : e, "RFID reader {Name}: {Problem}", link.Name, text);
                _states[link.Id] = new("problem", text);
            }
            try { await Task.Delay(wait, stop); } catch (OperationCanceledException) { return; }
            wait = wait * 2 < LongestWait ? wait * 2 : LongestWait;
        }
    }

    private async Task ReadOn(D2184Reader reader, Link link, string firmware, CancellationToken stop)
    {
        var shared = RfidFeed.Shared(link.Spots);
        var shelves = link.Spots.Where(s => s.Purpose == "shelf").Select(s => s.Key).Distinct().ToList();
        var told = long.MinValue;
        var (began, looked, sounds, power) = (clock.GetUtcNow().UtcDateTime, 0L, 0L, 0);
        _ring.TryRemove(link.Id, out _);

        async Task Tell(Spot spot, List<ReadIn> reads)
        {
            var fresh = feed.Fresh(spot.Key, reads);
            var now = Environment.TickCount64;
            if (fresh.Count == 0 && told != long.MinValue && now - told < Beat.TotalMilliseconds) return;
            if (await Pass(link, stop, (s, r) => s.Record(r, spot, fresh))) { await Siren(reader, link, true, stop); sounds = now; }
            told = now;
        }

        await Siren(reader, link, false, stop); // a line that broke while it sounded
        // Under 20 dBm a reader has only the setting it keeps. One that does not go that low reads with the least it can.
        var kept = link.Spots.Exists(s => s.Power is > 0 and < D2184Reader.LeastForNow);
        var tooLow = kept && !await reader.KeepPower(link.Spots.Where(s => s.Power > 0).DistinctBy(s => s.Antenna).ToDictionary(s => s.Antenna, s => s.Power), _forNow.ContainsKey(link.Address), stop);
        if (tooLow) kept = false; else if (kept) _forNow.TryRemove(link.Address, out _);
        try
        {
            while (true)
            {
                if (sounds != 0 && Environment.TickCount64 - sounds > Sounding.TotalMilliseconds) { await Siren(reader, link, false, stop); sounds = 0; }
                if (_ring.TryRemove(link.Id, out _)) { await Siren(reader, link, true, stop); sounds = Environment.TickCount64; }
                var missing = new List<Spot>();
                var counters = new List<(Spot Spot, ReadIn Read)>();
                foreach (var spot in link.Spots)
                {
                    if (!kept && spot.Power > 0 && Math.Max(spot.Power, D2184Reader.LeastForNow) is var want && want != power) { _forNow[link.Address] = true; await reader.Power(want, stop); power = want; }
                    if (await reader.Read(spot.Antenna, stop, epc => feed.Hear(spot.Key, epc)) is not { } reads) { missing.Add(spot); continue; }
                    // Counters that share a reader wait for the whole round, to see who hears each tag best.
                    if (shared && spot.Purpose == "till") counters.AddRange(reads.Select(r => (spot, r))); else await Tell(spot, reads);
                }
                foreach (var (spot, reads) in feed.Nearest(link.Id, counters)) await Tell(spot, reads);
                if (missing.Exists(s => s.Purpose == "shelf")) began = clock.GetUtcNow().UtcDateTime; // with an antenna off, nobody can say what is gone
                else if (shelves.Count > 0 && Environment.TickCount64 - looked > 1000)
                {
                    looked = Environment.TickCount64;
                    foreach (var shelf in shelves)
                        if (feed.Gone(shelf, began, Taken) is { Count: > 0 } gone) await Pass(link, stop, async (s, r) => { await s.Left(r, gone); return false; });
                }
                int[] off = [.. missing.Select(s => s.Antenna)];
                var plugged = new List<int>();
                for (var socket = 1; socket <= 4; socket++) if (!off.Contains(socket) && await reader.Plugged(socket, stop)) plugged.Add(socket);
                _states[link.Id] = off.Length == link.Spots.Count ? new("problem", plugged.Count == 0 ? "The reader answers, but no antenna is connected to it." : $"The antenna is in socket {string.Join(" and ", plugged)}, but socket {string.Join(" and ", off)} is the one in use.", off, [.. plugged])
                    : new("on", $"Connected. Firmware {firmware}.{(off.Length > 0 ? $" No antenna on port {string.Join(" and ", off)}." : "")}{(tooLow ? $" It does not go below {D2184Reader.LeastForNow} dBm, so it reads with {D2184Reader.LeastForNow}." : "")}", off, [.. plugged]);
                await Task.Delay(Pause, stop);
            }
        }
        finally
        {
            // Someone changed or switched off this reader while it sounded. Nobody else would silence it.
            if (sounds != 0 && stop.IsCancellationRequested) try { using var soon = new CancellationTokenSource(TimeSpan.FromSeconds(2)); await Siren(reader, link, false, soon.Token); } catch (OperationCanceledException) { }
        }
    }

    private async Task Siren(D2184Reader reader, Link link, bool on, CancellationToken stop)
    {
        foreach (var port in Ports(link.Siren))
            try { await reader.Output(port, on, stop); }
            catch (ReaderProblem e) { log.LogWarning("Port {Port} of RFID reader {Name} could not be switched: {Problem}", port, link.Name, e.Message); }
    }

    /// <summary>Saves what a reader saw. True when it is a reason to sound the alarm.</summary>
    private async Task<bool> Pass(Link link, CancellationToken stop, Func<RfidService, RfidReader, Task<bool>> work)
    {
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<Db>();
            await using var tx = await db.BeginWrite(stop);
            if (await db.RfidReaders.FindAsync([link.Id], stop) is not { Active: true } reader) return false;
            var alarm = await work(scope.ServiceProvider.GetRequiredService<RfidService>(), reader);
            await tx.CommitAsync(stop);
            db.Announce();
            return alarm;
        }
        // A busy database must not cut the line to the reader.
        catch (Exception e) when (e is not OperationCanceledException) { log.LogError(e, "What RFID reader {Name} read could not be saved", link.Name); return false; }
    }
}
