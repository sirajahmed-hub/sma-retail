using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;

namespace SmaRetail.Services;

/// <param name="Kind">connecting, on or problem.</param>
public sealed record ReaderState(string Kind, string Text);

/// <summary>
/// Keeps a line open to every D2184B that has an address, reads its tags and passes them on, as if the reader had sent them itself.
/// A reader that is switched off or unplugged is tried again until it answers.
/// </summary>
public sealed class ReaderLinks(IServiceScopeFactory scopes, RfidFeed feed, ILogger<ReaderLinks> log, TimeProvider clock) : BackgroundService
{
    private sealed record Link(Guid Id, string Name, string Address, string Antennas, int Power, string Purpose, int Siren);
    /// <summary>How long a shelf reader must miss a tag before the piece counts as taken. A tag is easily missed for a moment when someone stands before it.</summary>
    public static readonly TimeSpan Taken = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan Sounding = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan Pause = TimeSpan.FromMilliseconds(50), Beat = TimeSpan.FromSeconds(30), LongestWait = TimeSpan.FromSeconds(20);

    private readonly ConcurrentDictionary<Guid, ReaderState> _states = new();
    private readonly SemaphoreSlim _look = new(0, 1);

    public ReaderState? State(Guid reader) => _states.GetValueOrDefault(reader);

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
        return await scope.ServiceProvider.GetRequiredService<Db>().RfidReaders.AsNoTracking().Where(r => r.Active && r.Address != "")
            .Select(r => new Link(r.Id, r.Name, r.Address, r.Antennas, r.Power, r.Purpose, r.Siren)).ToDictionaryAsync(r => r.Id, stop);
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
                if (link.Power > 0) await reader.Power(link.Power, stop);
                log.LogInformation("RFID reader {Name} is connected at {Address}, firmware {Firmware}", link.Name, link.Address, firmware);
                wait = TimeSpan.FromSeconds(1);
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
        var antennas = link.Antennas.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(int.Parse).ToList();
        var told = long.MinValue;
        var (began, looked, sounds) = (clock.GetUtcNow().UtcDateTime, 0L, 0L);
        await Siren(reader, link, false, stop); // a line that broke while it sounded
        while (true)
        {
            if (sounds != 0 && Environment.TickCount64 - sounds > Sounding.TotalMilliseconds) { await Siren(reader, link, false, stop); sounds = 0; }
            var missing = new List<int>();
            foreach (var antenna in antennas)
            {
                if (await reader.Read(antenna, stop, epc => feed.Hear(link.Id, epc)) is not { } reads) { missing.Add(antenna); continue; }
                var fresh = feed.Fresh(link.Id, reads);
                var now = Environment.TickCount64;
                if (fresh.Count == 0 && told != long.MinValue && now - told < Beat.TotalMilliseconds) continue;
                if (await Pass(link, stop, (s, r) => s.Record(r, fresh))) { await Siren(reader, link, true, stop); sounds = now; }
                told = now;
            }
            if (missing.Count > 0) began = clock.GetUtcNow().UtcDateTime; // with an antenna off, nobody can say what is gone
            else if (link.Purpose == "shelf" && Environment.TickCount64 - looked > 1000)
            {
                looked = Environment.TickCount64;
                if (feed.Gone(link.Id, began, Taken) is { Count: > 0 } gone) await Pass(link, stop, async (s, r) => { await s.Left(r, gone); return false; });
            }
            _states[link.Id] = missing.Count == antennas.Count ? new("problem", "The reader answers, but no antenna is connected to it.")
                : new("on", $"Connected. Firmware {firmware}.{(missing.Count > 0 ? $" No antenna on port {string.Join(" and ", missing)}." : "")}");
            await Task.Delay(Pause, stop);
        }
    }

    private async Task Siren(D2184Reader reader, Link link, bool on, CancellationToken stop)
    {
        if (link.Siren == 0) return;
        try { await reader.Output(link.Siren, on, stop); }
        catch (ReaderProblem e) { log.LogWarning("The siren on RFID reader {Name} could not be switched: {Problem}", link.Name, e.Message); }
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
