using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;

namespace SmaRetail.Services;

public record TagRead(long Seq, string Epc, DateTime At, int? Rssi, Guid ReaderId, Guid? VariantId, string? Product, string Status, string? Where = null);
/// <param name="Antenna">The number of the antenna that saw it, from a reader whose antennas have places of their own.</param>
public record ReadIn(string Epc, int? Rssi, int? Antenna = null);

/// <summary>One place where tags are read: an antenna with a job of its own, or a whole reader.</summary>
/// <param name="Key">What the live reads are kept under: the antenna's id, or the reader's when all its antennas do the same.</param>
/// <param name="Antenna">Its number, or 0 for a whole reader that sends by itself.</param>
public sealed record Spot(Guid Key, int Antenna, string Purpose, Guid? TillId, int Power)
{
    public static List<Spot> Of(RfidReader r, IEnumerable<RfidAntenna> antennas)
    {
        var own = antennas.Where(a => a.ReaderId == r.Id).OrderBy(a => a.Number).Select(a => new Spot(a.Id, a.Number, a.Purpose, a.TillId, a.Power)).ToList();
        if (own.Count > 0) return own;
        if (r.Address == "") return [new(r.Id, 0, r.Purpose, r.TillId, 0)];
        return [.. r.Antennas.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(n => new Spot(r.Id, int.Parse(n), r.Purpose, r.TillId, r.Power))];
    }

    /// <summary>Every place of these readers.</summary>
    public static async Task<List<(RfidReader Reader, Spot Spot)>> Of(Db db, IQueryable<RfidReader> readers)
    {
        var rows = await readers.AsNoTracking().OrderBy(r => r.Name).ToListAsync();
        var ids = rows.Select(r => r.Id).ToList();
        var antennas = await db.RfidAntennas.AsNoTracking().Where(a => ids.Contains(a.ReaderId)).ToListAsync();
        return [.. rows.SelectMany(r => Of(r, antennas).Select(s => (r, s)))];
    }

    /// <summary>"Front counter, antenna 2", or only the name when the whole reader has one job.</summary>
    public string Name(RfidReader r) => Key == r.Id ? r.Name : $"{r.Name}, antenna {Antenna}";
}
/// <param name="Note">Something to look at, though the tag was taken.</param>
public record ReceiptLine(Guid Id, Guid SaleId, Guid VariantId, long Qty, long Returned, string Epcs);
public record ClaimResult(string Epc, bool Ok, Guid? VariantId, string? Reason, string? Note = null);
/// <summary>One piece as it is entered: the EPC on its tag, its serial number, or both. Without an EPC it is given one.</summary>
public record PieceIn(string? Epc, string? Serial = null);

/// <summary>Live reads, in memory only. A tag lying on the counter is read many times a second but reported once.</summary>
public sealed class RfidFeed(TimeProvider clock)
{
    private static readonly TimeSpan Quiet = TimeSpan.FromSeconds(3), Keep = TimeSpan.FromMinutes(10);
    private readonly ConcurrentDictionary<(Guid Reader, string Epc), DateTime> _seen = new(), _heard = new();
    private readonly ConcurrentDictionary<Guid, ConcurrentDictionary<Guid, Channel<TagRead?>>> _tills = new();
    private readonly LinkedList<(TagRead Read, Guid? Till)> _recent = new();
    private long _seq;

    /// <summary>True when this tag was not in front of this reader a moment ago.</summary>
    public bool IsNew(Guid reader, string epc)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        var fresh = true;
        _seen.AddOrUpdate((reader, epc), now, (_, last) => { fresh = now - last > Quiet; return now; });
        if (_seen.Count > 20_000)
            foreach (var old in _seen.Where(s => now - s.Value > Keep).Select(s => s.Key).ToList()) _seen.TryRemove(old, out _);
        return fresh;
    }

    /// <summary>The proper EPCs among these, each once, that were not in front of this reader a moment ago.</summary>
    public List<ReadIn> Fresh(Guid reader, IEnumerable<ReadIn> reads) =>
        [.. reads.Select(r => new ReadIn(Epc.Clean(r.Epc) ?? "", r.Rssi)).Where(r => r.Epc != "").DistinctBy(r => r.Epc).Where(r => IsNew(reader, r.Epc))];

    /// <summary>How much stronger another counter must hear a tag before it moves there, in dB. The strength of a tag that lies still goes up and down by a few.</summary>
    private const int Clearly = 6;
    private readonly ConcurrentDictionary<(Guid Reader, string Epc), (Guid Key, DateTime At)> _counter = new();

    /// <summary>
    /// Two counters stand close, and the antennas of both hear the same tag. It belongs to the one that hears it best, and stays there until another hears it clearly better.
    /// Only for the counters of one reader: the strengths of two machines cannot be compared.
    /// </summary>
    public List<(Spot Spot, List<ReadIn> Reads)> Nearest(Guid reader, IEnumerable<(Spot Spot, ReadIn Read)> round)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        var kept = new List<(Spot Spot, ReadIn Read)>();
        foreach (var tag in round.Select(x => (x.Spot, Read: x.Read with { Epc = Epc.Clean(x.Read.Epc) ?? "" })).Where(x => x.Read.Epc != "").GroupBy(x => x.Read.Epc))
        {
            var heard = tag.GroupBy(x => x.Spot.TillId).Select(g => g.MaxBy(x => x.Read.Rssi ?? int.MinValue)).OrderByDescending(x => x.Read.Rssi ?? int.MinValue).ToList();
            var best = heard[0];
            if (_counter.TryGetValue((reader, tag.Key), out var last) && now - last.At <= Quiet && last.Key != best.Spot.TillId)
            {
                var there = heard.FindIndex(x => x.Spot.TillId == last.Key);
                if (there < 0) continue; // its own counter only missed it this time
                if ((best.Read.Rssi ?? 0) - (heard[there].Read.Rssi ?? 0) < Clearly) best = heard[there];
            }
            _counter[(reader, tag.Key)] = (best.Spot.TillId!.Value, now);
            kept.Add(best);
        }
        if (_counter.Count > 20_000)
            foreach (var old in _counter.Where(c => now - c.Value.At > Keep).Select(c => c.Key).ToList()) _counter.TryRemove(old, out _);
        return [.. kept.GroupBy(x => x.Spot).Select(g => (g.Key, g.Select(x => x.Read).ToList()))];
    }

    /// <summary>True when the antennas of one reader fill the carts of more than one till.</summary>
    public static bool Shared(IEnumerable<Spot> spots) => spots.Where(s => s.Purpose == "till").Select(s => s.TillId).Distinct().Skip(1).Any();

    public void Publish(TagRead read, Guid? tillId)
    {
        read = read with { Seq = Interlocked.Increment(ref _seq) };
        lock (_recent)
        {
            _recent.AddLast((read, tillId));
            while (_recent.Count > 2000) _recent.RemoveFirst();
        }
        if (tillId is { } t && _tills.TryGetValue(t, out var listeners))
            foreach (var l in listeners.Values) l.Writer.TryWrite(read);
    }

    /// <summary>Notes a tag the moment it answers. Someone who watches the number on a screen should not wait until the reader has been round all tags.</summary>
    public void Hear(Guid reader, string raw)
    {
        if (Epc.Clean(raw) is not { } epc) return;
        var now = clock.GetUtcNow().UtcDateTime;
        _heard[(reader, epc)] = now;
        if (_heard.Count > 20_000)
            foreach (var old in _heard.Where(h => now - h.Value > Keep).Select(h => h.Key).ToList()) _heard.TryRemove(old, out _);
    }

    /// <summary>Every tag that answered this reader since then, whether it lay there before or not. So a scan finds the same tags however often it is started.</summary>
    public List<string> Heard(IReadOnlyCollection<Guid> places, DateTime since) => [.. _heard.Where(h => places.Contains(h.Key.Reader) && h.Value >= since).Select(h => h.Key.Epc).Distinct()];

    /// <summary>
    /// What lies on a till now. Where counters share a reader, a tag is on none of them until the first round is over and says who hears it best.
    /// Otherwise the neighbour's item would be on both for a moment.
    /// </summary>
    public List<string> On(Guid till, IEnumerable<(Guid Reader, Guid Key, bool Shared)> places, DateTime since)
    {
        var mine = places.ToDictionary(p => p.Key, p => (p.Reader, p.Shared));
        return [.. _heard.Where(h => h.Value >= since && mine.TryGetValue(h.Key.Reader, out var at)
            && (!at.Shared || _counter.TryGetValue((at.Reader, h.Key.Epc), out var whose) && whose.Key == till && whose.At >= since)).Select(h => h.Key.Epc).Distinct()];
    }

    /// <summary>
    /// Tags that lay before this reader and have not for a while, each told once. Left out are those another reader has seen since: that one knows better where they are.
    /// <paramref name="since"/> is when the reader began to look, so a reader that was unplugged does not call everything gone.
    /// </summary>
    public List<string> Gone(Guid reader, DateTime since, TimeSpan after)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        if (now - since < after) return [];
        var old = _seen.Where(s => s.Key.Reader == reader && now - s.Value >= after).ToList();
        if (old.Count == 0) return [];
        var elsewhere = _seen.Where(s => s.Key.Reader != reader).GroupBy(s => s.Key.Epc).ToDictionary(g => g.Key, g => g.Max(s => s.Value));
        return [.. old.Where(s => _seen.TryRemove(s.Key, out _) && !(elsewhere.TryGetValue(s.Key.Epc, out var later) && later >= s.Value)).Select(s => s.Key.Epc)];
    }

    /// <summary>Tells these tills at once that something unpaid is at the door. It is not kept, so a till that opens later hears no old alarm.</summary>
    public void Warn(TagRead read, IEnumerable<Guid> tills)
    {
        read = read with { Seq = Interlocked.Increment(ref _seq) };
        foreach (var t in tills)
            if (_tills.TryGetValue(t, out var listeners)) foreach (var l in listeners.Values) l.Writer.TryWrite(read);
    }

    public long Latest => Interlocked.Read(ref _seq);

    /// <summary>Tags in front of a till's reader at this moment, first told after <paramref name="since"/>. They were told once, and would otherwise stay silent until they are lifted.</summary>
    private List<TagRead> Lying(Guid tillId, long since)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        if (since > Latest) since = 0; // counted before this program was started again
        lock (_recent) return [.. _recent.Where(r => r.Till == tillId && r.Read.Seq > since && _seen.TryGetValue((r.Read.ReaderId, r.Read.Epc), out var last) && now - last <= Quiet)
            .GroupBy(r => r.Read.Epc).Select(g => g.Last().Read).OrderBy(r => r.Seq)];
    }

    /// <summary>
    /// Yields reads for one till, and null now and then so a dead connection is noticed. It starts with the tags that lie there already.
    /// A till that comes back after a break says which read it heard last, so something the cashier took out of the cart does not jump back in.
    /// </summary>
    public async IAsyncEnumerable<TagRead?> Listen(Guid tillId, long since, [EnumeratorCancellation] CancellationToken ct)
    {
        var id = Guid.NewGuid();
        var channel = Channel.CreateBounded<TagRead?>(new BoundedChannelOptions(1000) { FullMode = BoundedChannelFullMode.DropOldest });
        var listeners = _tills.GetOrAdd(tillId, _ => new());
        listeners[id] = channel;
        using var beat = new Timer(_ => channel.Writer.TryWrite(null), null, 15_000, 15_000);
        try
        {
            var told = since;
            foreach (var r in Lying(tillId, since)) { told = Math.Max(told, r.Seq); yield return r; }
            await foreach (var r in channel.Reader.ReadAllAsync(ct)) if (r is null || r.Seq > told) yield return r;
        }
        finally { listeners.TryRemove(id, out _); }
    }
}

public sealed class RfidService(Db db, RfidFeed feed, TimeProvider clock)
{
    private static readonly TimeSpan ClaimFor = TimeSpan.FromMinutes(10);
    private DateTime Now => clock.GetUtcNow().UtcDateTime;

    /// <summary>What a reader saw. Till readers fill the cart, stock readers count, shelf and trolley readers keep the flag, door readers warn.</summary>
    public async Task<object> Ingest(RfidReader reader, ReadIn[] reads)
    {
        if (reads is not { Length: > 0 and <= 500 }) throw new Refuse("reads.size", "Send between 1 and 500 reads.");
        var spots = Spot.Of(reader, await db.RfidAntennas.AsNoTracking().Where(a => a.ReaderId == reader.Id).ToListAsync());
        // Without a number it is the first antenna. One that has no job here is left out.
        var placed = reads.Select(r => (Spot: spots[0].Key == reader.Id || r.Antenna is null ? spots[0] : spots.Find(s => s.Antenna == r.Antenna), Read: r)).Where(x => x.Spot is not null).Select(x => (Spot: x.Spot!, x.Read)).ToList();
        foreach (var (spot, r) in placed) feed.Hear(spot.Key, r.Epc);
        var shared = RfidFeed.Shared(spots);
        var groups = placed.Where(x => !shared || x.Spot.Purpose != "till").GroupBy(x => x.Spot).Select(g => (Spot: g.Key, Reads: g.Select(x => x.Read).ToList())).ToList();
        if (shared) groups.AddRange(feed.Nearest(reader.Id, placed.Where(x => x.Spot.Purpose == "till")));
        var (accepted, alarm) = (0, false);
        foreach (var (spot, mine) in groups)
        {
            var fresh = feed.Fresh(spot.Key, mine);
            alarm |= await Record(reader, spot, fresh);
            accepted += fresh.Count;
        }
        return new { Accepted = accepted, Ignored = reads.Length - accepted, Alarm = alarm };
    }

    /// <summary>Writes down tags that were not in front of this antenna a moment ago, and tells who is waiting for them. True when one sets off the door.</summary>
    public async Task<bool> Record(RfidReader reader, Spot spot, List<ReadIn> fresh)
    {
        reader.LastSeenAt = Now;
        var epcs = fresh.Select(r => r.Epc).ToList();
        var tags = await db.RfidTags.Where(t => epcs.Contains(t.Epc)).ToDictionaryAsync(t => t.Epc);
        var vids = tags.Values.Select(t => t.VariantId).Distinct().ToList();
        var names = await db.Variants.Include(v => v.Product).Where(v => vids.Contains(v.Id)).ToDictionaryAsync(v => v.Id, SalesService.Describe);
        var unpaid = new List<TagRead>();
        var published = new List<TagRead>();
        foreach (var (epc, rssi, _) in fresh)
        {
            var tag = tags.GetValueOrDefault(epc);
            if (tag is not null) { tag.LastSeenAt = Now; tag.LastReaderId = reader.Id; }
            if (spot.Purpose == "door" && tag is { Status: "sold", Guessed: true }) tag.Guessed = false; // it was this one after all
            if (tag is { Status: "in-stock" or "missing" }) switch (spot.Purpose)
            {
                case "shelf" when tag.ClaimedBy is null || tag.ClaimExpires < Now: tag.PickedAt = null; break;
                case "trolley": tag.PickedAt ??= Now; break;
                // Flag 1 or 0: nobody paid for it. Flag 2 goes out in silence.
                case "door" when !await JustPaid(tag):
                    // Someone standing in the doorway is one alarm, not twenty.
                    var lately = Now.AddMinutes(-2);
                    if (!await db.RfidAlerts.AnyAsync(a => a.Epc == epc && a.ReaderId == reader.Id && a.ClearedAt == null && a.At >= lately))
                        db.RfidAlerts.Add(new RfidAlert { StoreId = reader.StoreId, ReaderId = reader.Id, Antenna = spot.Key == reader.Id ? 0 : spot.Antenna, Epc = epc, VariantId = tag.VariantId, At = Now });
                    unpaid.Add(new TagRead(0, epc, Now, rssi, spot.Key, tag.VariantId, names.GetValueOrDefault(tag.VariantId), "door-alarm", spot.Name(reader)));
                    break;
            }
            published.Add(new TagRead(0, epc, Now, rssi, spot.Key, tag?.VariantId, tag is null ? null : names.GetValueOrDefault(tag.VariantId), tag is { Guessed: true } && spot.Purpose != "door" ? "in-stock" : tag?.Status ?? "unknown"));
        }
        await db.SaveChangesAsync();
        foreach (var r in published) feed.Publish(r, spot.Purpose == "till" ? spot.TillId : null);
        if (unpaid.Count > 0)
        {
            var tills = await db.Tills.Where(t => t.StoreId == reader.StoreId && !t.Retired).Select(t => t.Id).ToListAsync();
            foreach (var r in unpaid) feed.Warn(r, tills);
        }
        return unpaid.Count > 0;
    }

    /// <summary>What lay on a shelf and is not there any more: a customer has it. Flag 1 becomes 0.</summary>
    public async Task Left(RfidReader reader, List<string> epcs)
    {
        foreach (var t in await db.RfidTags.Where(t => epcs.Contains(t.Epc) && t.StoreId == reader.StoreId && t.Status == "in-stock" && t.PickedAt == null).ToListAsync()) t.PickedAt = Now;
        await db.SaveChangesAsync();
    }

    /// <summary>How long after paying a piece that nobody read at the till may still go out through the door.</summary>
    private static readonly TimeSpan ToLeave = TimeSpan.FromHours(1);

    /// <summary>
    /// True for a piece that is paid for although its EPC was not read at the till, because it was sold by stock code or barcode a moment ago.
    /// Its EPC goes with that receipt now, so the ones that stay in stock are exactly the pieces still in the shop.
    /// </summary>
    private async Task<bool> JustPaid(RfidTag tag)
    {
        var since = Now - ToLeave;
        // Another EPC was written off in its place, only because it was the next in line.
        var other = await (from t in db.RfidTags join s in db.Sales on t.SaleId equals s.Id
                           where t.Guessed && t.Status == "sold" && t.VariantId == tag.VariantId && t.StoreId == tag.StoreId && !s.Voided && s.SoldAt >= since
                           orderby s.SoldAt, t.Epc select t).FirstOrDefaultAsync();
        if (other is not null)
        {
            tag.Status = "sold"; tag.SaleId = other.SaleId; tag.ClaimedBy = null; tag.ClaimExpires = null;
            other.Status = "in-stock"; other.SaleId = null; other.Guessed = false;
            await db.SaveChangesAsync();
            return true;
        }
        // Or a receipt from the last hour has fewer EPCs than pieces.
        var kits = await db.BundleItems.Where(b => b.ComponentVariantId == tag.VariantId).ToDictionaryAsync(b => b.BundleVariantId, b => b.Qty);
        var items = kits.Keys.Append(tag.VariantId).ToList();
        foreach (var s in await db.Sales.Include(s => s.Lines).Where(s => s.StoreId == tag.StoreId && s.Kind == "sale" && !s.Voided && s.SoldAt >= since && s.Lines.Any(l => items.Contains(l.VariantId))).OrderBy(s => s.SoldAt).ToListAsync())
        {
            var lines = s.Lines.Where(l => items.Contains(l.VariantId)).ToList();
            var pieces = lines.Sum(l => (l.Qty - l.Returned) / 1000 * (l.VariantId == tag.VariantId ? 1 : kits[l.VariantId] / 1000));
            if (await db.RfidTags.CountAsync(t => t.SaleId == s.Id && t.VariantId == tag.VariantId && t.Status == "sold") >= pieces) continue;
            tag.Status = "sold"; tag.SaleId = s.Id; tag.ClaimedBy = null; tag.ClaimExpires = null;
            await db.SaveChangesAsync();
            return true;
        }
        return false;
    }

    /// <summary>Reserves tags for one till's cart. The exclusive transaction makes sure only one till can win.</summary>
    public async Task<List<ClaimResult>> Claim(string[] raw, Till till)
    {
        var results = new List<ClaimResult>();
        var stores = await db.Stores.ToDictionaryAsync(s => s.Id);
        var today = stores[till.StoreId].DateAt(Now);
        foreach (var epc in Epc.CleanAll(raw))
        {
            var tag = await db.RfidTags.FindAsync(epc);
            await StillHere(tag);
            var why = tag switch
            {
                null => "This tag is not linked to a product.",
                { Status: "sold" } => "This item has already been sold.",
                { Status: "retired" } => "This tag has been retired.",
                { Status: "in-transit" } => "This item is on its way to another store.",
                _ when tag.StoreId != till.StoreId => $"This item is in the stock of {stores[tag.StoreId].Name}, not of this store.",
                _ when tag.ClaimedBy is { } other && other != till.Id && tag.ClaimExpires > Now => "This item is in another till's cart.",
                { Expires: { } date } when date < today => $"This piece expired on {date:d MMM yyyy}. Take it off the shelf.",
                _ => null,
            };
            // An EPC picked from the list is not proof that it is on a tag, so one that was never read stays that way until it is sold.
            if (why is null) { tag!.ClaimedBy = till.Id; tag.ClaimExpires = Now + ClaimFor; tag.PickedAt ??= Now; if (!tag.Made || tag.LastSeenAt is not null) tag.LastSeenAt = Now; }
            results.Add(new(epc, why is null, tag?.VariantId, why));
        }
        return results;
    }

    public async Task Release(string[] raw, Till till)
    {
        var epcs = Epc.CleanAll(raw);
        foreach (var t in await db.RfidTags.Where(t => epcs.Contains(t.Epc) && t.ClaimedBy == till.Id).ToListAsync()) { t.ClaimedBy = null; t.ClaimExpires = null; t.PickedAt = null; } // it goes back to its shelf
    }

    /// <summary>The most pieces that can get their EPCs in one go.</summary>
    public const int Most = 2000;

    /// <summary>"SMA" in hex, the item's number and the piece's number: 24 characters, like any other EPC. No maker's tags start this way, so ours never clash with theirs.</summary>
    public static string EpcFor(int item, long piece) => $"534D41{item:D8}{piece:D10}";

    /// <summary>Makes the next EPCs for an item. Nothing is saved here, so it also serves to show them beforehand.</summary>
    public async Task<List<string>> Next(Variant v, int count)
    {
        if (v.EpcNo == 0)
        {
            var saved = await db.Variants.MaxAsync(x => (int?)x.EpcNo) ?? 0;
            v.EpcNo = Math.Max(saved, db.Variants.Local.Select(x => x.EpcNo).DefaultIfEmpty().Max()) + 1;
        }
        var made = new List<string>(count);
        while (made.Count < count)
        {
            var batch = Enumerable.Range(1, count - made.Count).Select(i => EpcFor(v.EpcNo, v.EpcLast + i)).ToList();
            v.EpcLast += batch.Count;
            // Someone may have typed one of these by hand.
            var used = (await db.RfidTags.Where(t => batch.Contains(t.Epc)).Select(t => t.Epc).ToListAsync()).Concat(db.RfidTags.Local.Select(t => t.Epc)).ToHashSet();
            made.AddRange(batch.Where(e => !used.Contains(e)));
        }
        return made;
    }

    /// <summary>Unread EPCs of each item as runs of piece numbers: [1, 250, 260, 300] is 1 to 250 and 260 to 300.</summary>
    public static List<object> Runs(List<(Guid VariantId, string Epc)> epcs)
    {
        var items = new List<object>();
        foreach (var g in epcs.GroupBy(e => (e.VariantId, Item: int.Parse(e.Epc.AsSpan(6, 8)))))
        {
            var runs = new List<long>();
            foreach (var n in g.Select(e => long.Parse(e.Epc.AsSpan(14))).Order())
                if (runs.Count > 0 && runs[^1] == n - 1) runs[^1] = n;
                else { runs.Add(n); runs.Add(n); }
            items.Add(new { V = g.Key.VariantId, No = g.Key.Item, R = runs });
        }
        return items;
    }

    private static string Short(string s) => s.Length > 40 ? s[..40] + "…" : s;

    /// <summary>
    /// Records single pieces: the ones entered with an EPC or a serial number, and <paramref name="make"/> more that get a new EPC.
    /// All of them or none: one bad entry refuses the rest, so the stock figure and the pieces stay equal.
    /// </summary>
    public async Task<List<string>> Give(Variant v, Guid storeId, PieceIn[]? pieces, int make, long qty, Guid? moveId, DateOnly? expires = null)
    {
        var p = v.Product!;
        var entered = (pieces ?? []).Select(x => (Epc: (x.Epc ?? "").Trim(), Serial: (x.Serial ?? "").Trim().ToUpperInvariant())).Where(x => x.Epc != "" || x.Serial != "").ToList();
        if (p.Serialized && (entered.Count(x => x.Serial != "") * 1000L != qty || make != 0))
            throw new Refuse("serial.needed", $"{SalesService.Describe(v)} needs a serial number for each piece. {entered.Count(x => x.Serial != "")} of {Money.ShowQty(qty)} entered.");
        if (entered.Count == 0 && make == 0) return [];
        if (make < 0 || entered.Count + (long)make > Most) throw new Refuse("epc.many", $"Give EPCs to at most {Most:N0} pieces at a time.");
        if (p.Kind != "standard" || p.SoldByWeight) throw new Refuse("epc.kind", "Only items counted in pieces can have an EPC each.");
        if ((entered.Count + make) * 1000L > qty) throw new Refuse("receive.tags", $"There are more EPCs than pieces for {SalesService.Describe(v)}.");

        var read = entered.Where(x => x.Epc != "").Select(x => x.Epc).ToList();
        if (read.FirstOrDefault(e => Epc.Clean(e) is null) is { } wrong) throw new Refuse("epc.format", $"\"{Short(wrong)}\" is not an EPC. It is 24 letters and digits (0-9, A-F).");
        var clean = read.Select(e => Epc.Clean(e)!).ToList();
        if (clean.GroupBy(e => e).FirstOrDefault(g => g.Count() > 1) is { } twice) throw new Refuse("epc.twice", $"EPC {twice.Key} is entered twice. Each piece needs its own.");
        var serials = entered.Where(x => x.Serial != "").Select(x => x.Serial).ToList();
        if (serials.FirstOrDefault(s => s.Length > 40) is { } big) throw new Refuse("serial.format", $"The serial number {Short(big)} is too long. It can have up to 40 characters.");
        if (serials.GroupBy(s => s).FirstOrDefault(g => g.Count() > 1) is { } same) throw new Refuse("serial.twice", $"Serial number {same.Key} is entered twice.");
        if (serials.Count > 0 && await db.RfidTags.Where(t => t.VariantId == v.Id && serials.Contains(t.Serial)).Select(t => t.Serial).FirstOrDefaultAsync() is { } known)
            throw new Refuse("serial.known", $"Serial number {known} was already entered for this item.");

        p.TrackRfid = true;
        if ((await Link(v.Id, storeId, [.. clean], moveId, numbered: true, expires)).FirstOrDefault(r => !r.Ok) is { } bad) throw new Refuse("receive.tag", $"EPC {bad.Epc}: {bad.Reason}");
        var at = Now; // one time for all of them, so a list of this entry stays in the order it was given
        var made = new Queue<string>(await Next(v, make + entered.Count(x => x.Epc == "")));
        var all = new List<string>();
        foreach (var (raw, serial) in entered)
        {
            var epc = Epc.Clean(raw) ?? Add(made.Dequeue());
            if (serial != "") (await db.RfidTags.FindAsync(epc))!.Serial = serial;
            all.Add(epc);
        }
        while (made.Count > 0) all.Add(Add(made.Dequeue()));
        return all;

        string Add(string epc) { db.RfidTags.Add(new RfidTag { Epc = epc, VariantId = v.Id, StoreId = storeId, Made = true, MoveId = moveId, CreatedAt = at, Expires = expires }); return epc; }
    }

    // ---------- pieces that leave without a sale ----------

    /// <summary>
    /// Takes the tags off items that are not in stock any more, so that each tag can go on another piece. Returns how many for each item.
    /// What was sold keeps its tag, and so does what is on its way to another store.
    /// </summary>
    public async Task<Dictionary<Guid, int>> Free(List<Guid> variants, Guid? storeId = null)
    {
        await db.SaveChangesAsync(); // the search below is in the database
        var tags = await db.RfidTags.Where(t => variants.Contains(t.VariantId) && (storeId == null || t.StoreId == storeId) && (t.Status == "in-stock" || t.Status == "missing")).ToListAsync();
        tags.ForEach(Free);
        return tags.GroupBy(t => t.VariantId).ToDictionary(g => g.Key, g => g.Count());
    }

    /// <summary>The tags of exactly these pieces, which leave the stock together. Each has to be a piece of this item in this store.</summary>
    public async Task<List<RfidTag>> Leaving(Guid storeId, Guid variantId, string[] raw, long qty)
    {
        var epcs = Epc.CleanAll(raw);
        if (epcs.Count * 1000L > qty) throw new Refuse("epc.many", $"{epcs.Count} EPCs are chosen, but only {Money.ShowQty(qty)} leave the stock.");
        var tags = await db.RfidTags.Where(t => epcs.Contains(t.Epc) && t.StoreId == storeId && t.VariantId == variantId && t.Status == "in-stock").ToListAsync();
        if (tags.Count < epcs.Count) throw new Refuse("epc.other", $"{epcs.Except(tags.Select(t => t.Epc)).First()} is not a piece of this item in this store.");
        return tags;
    }

    /// <summary>A free tag can be linked to any item again.</summary>
    public static void Free(RfidTag t) { t.Status = "retired"; t.PickedAt = null; t.ClaimedBy = null; t.ClaimExpires = null; }

    // ---------- every piece in stock has an EPC ----------

    /// <summary>The most EPCs made by one change of stock. A slip of the finger in a quantity must not fill the database.</summary>
    public const int MostAtOnce = 20_000;

    /// <summary>Only items counted in pieces can have an EPC each, and one with serial numbers needs those typed or scanned.</summary>
    public static bool EachHasEpc(Product p) => p is { TrackRfid: true, Kind: "standard", SoldByWeight: false, Serialized: false };

    /// <summary>EPCs the system made that no reader has seen. Nobody can tell these pieces apart, so one can stand in for another.</summary>
    private IQueryable<RfidTag> Unread(Guid storeId, Guid variantId) =>
        db.RfidTags.Where(t => t.StoreId == storeId && t.VariantId == variantId && t.Status == "in-stock" && t.Made && t.LastSeenAt == null && t.Serial == "" && (t.ClaimedBy == null || t.ClaimExpires < Now))
            .OrderBy(t => t.Expires == null).ThenBy(t => t.Expires).ThenBy(t => t.Epc); // what expires first is assumed to leave first, as the batches do

    /// <summary>
    /// Brings the EPCs of an item in line with its stock: new ones for pieces that have none, and unread ones taken away when there are too many.
    /// An EPC that was read from a tag is never touched. Returns the new ones.
    /// </summary>
    public async Task<List<string>> Settle(Guid storeId, Guid variantId, Guid? moveId = null, bool erase = false, DateOnly? expires = null)
    {
        var v = await db.Variants.Include(v => v.Product).FirstAsync(v => v.Id == variantId);
        if (!EachHasEpc(v.Product!)) return [];
        await db.SaveChangesAsync(); // the counts below come from the database
        var pieces = Math.Max(0, await db.StockLevels.Where(l => l.StoreId == storeId && l.VariantId == variantId).Select(l => l.OnHand).FirstOrDefaultAsync() / 1000);
        var have = await db.RfidTags.CountAsync(t => t.StoreId == storeId && t.VariantId == variantId && t.Status == "in-stock");
        if (have > pieces)
            foreach (var t in await Unread(storeId, variantId).Take((int)Math.Min(have - pieces, MostAtOnce)).ToListAsync())
                if (erase) db.RfidTags.Remove(t); else t.Status = "retired";
        var made = new List<string>();
        var at = Now;
        for (var left = (int)Math.Min(pieces - have, MostAtOnce); left > 0; left -= Most)
            foreach (var epc in await Next(v, Math.Min(left, Most)))
            {
                db.RfidTags.Add(new RfidTag { Epc = epc, VariantId = variantId, StoreId = storeId, Made = true, MoveId = moveId, CreatedAt = at, Expires = expires });
                made.Add(epc);
            }
        return made;
    }

    /// <summary>Every item in every store. Run at start-up, so stock from before this rule gets its EPCs too.</summary>
    public async Task<int> SettleAll()
    {
        var tags = (await db.RfidTags.Where(t => t.Status == "in-stock").GroupBy(t => new { t.StoreId, t.VariantId }).Select(g => new { g.Key.StoreId, g.Key.VariantId, N = g.Count() }).ToListAsync()).ToDictionary(x => (x.StoreId, x.VariantId), x => (long)x.N);
        var levels = await db.StockLevels.AsNoTracking().Where(l => l.OnHand >= 1000 && db.Variants.Any(v => v.Id == l.VariantId && v.Product!.TrackRfid && !v.Product.Serialized && !v.Product.SoldByWeight && v.Product.Kind == "standard")).ToListAsync();
        var made = 0;
        foreach (var l in levels.Where(l => tags.GetValueOrDefault((l.StoreId, l.VariantId)) < l.OnHand / 1000))
        {
            made += (await Settle(l.StoreId, l.VariantId)).Count;
            await db.SaveChangesAsync();
            db.ChangeTracker.Clear(); // a big shop would otherwise hold every EPC in memory
        }
        return made;
    }

    /// <summary>Pieces that leave without being read: the EPCs next in line go with them.</summary>
    public async Task<List<RfidTag>> Take(Guid storeId, Guid variantId, int pieces)
    {
        if (pieces <= 0) return [];
        await db.SaveChangesAsync();
        return await Unread(storeId, variantId).Take(pieces).ToListAsync();
    }

    /// <summary>
    /// An EPC that was only written off as "next in line" has turned up, so its piece was not the one sold. Another EPC takes its place on that sale.
    /// </summary>
    public async Task StillHere(RfidTag? tag)
    {
        if (tag is not { Status: "sold", Guessed: true }) return;
        var sale = tag.SaleId;
        var other = (await Take(tag.StoreId, tag.VariantId, 1)).FirstOrDefault();
        if (other is not null) { other.Status = "sold"; other.SaleId = sale; other.Guessed = true; }
        tag.Status = "in-stock"; tag.SaleId = null; tag.Guessed = false;
        await db.SaveChangesAsync();
    }

    /// <summary>
    /// The EPCs on these receipts as they are known now, by line. What was written on a receipt never changes, but an EPC on it that was only the next in line
    /// may turn out to be still in the shop, and a piece nobody read at the till may be recognised at the door.
    /// </summary>
    public async Task<Dictionary<Guid, string>> OnReceipts(IEnumerable<ReceiptLine> list)
    {
        var lines = list.ToList();
        var ids = lines.Select(l => l.SaleId).Distinct().ToList();
        var sales = await db.Sales.AsNoTracking().Where(s => ids.Contains(s.Id) && s.Kind == "sale" && !s.Voided).ToDictionaryAsync(s => s.Id, s => s.SoldAt);
        var sold = (await db.RfidTags.AsNoTracking().Where(t => t.SaleId != null && ids.Contains(t.SaleId.Value)).Select(t => new { t.Epc, t.VariantId, t.SaleId }).ToListAsync()).ToLookup(t => t.SaleId!.Value);
        var written = lines.SelectMany(l => l.Epcs.Split(',', StringSplitOptions.RemoveEmptyEntries)).Distinct().ToList();
        // On no receipt, or on another one, although they were here before this sale: not the pieces that were sold on it.
        var elsewhere = (await db.RfidTags.AsNoTracking().Where(t => written.Contains(t.Epc)).Select(t => new { t.Epc, t.SaleId, t.CreatedAt }).ToListAsync()).ToDictionary(t => t.Epc);
        var now = lines.ToDictionary(l => l.Id, l => l.Epcs.Split(',', StringSplitOptions.RemoveEmptyEntries)
            .Where(e => l.Returned != 0 || !sales.TryGetValue(l.SaleId, out var at) || !elsewhere.TryGetValue(e, out var t) || t.SaleId == l.SaleId || t.CreatedAt > at).ToList());
        foreach (var sale in lines.Where(l => sales.ContainsKey(l.SaleId)).GroupBy(l => l.SaleId))
            foreach (var tag in sold[sale.Key].Where(t => !sale.Any(l => now[l.Id].Contains(t.Epc))).OrderBy(t => t.Epc))
                now[(sale.FirstOrDefault(l => l.VariantId == tag.VariantId && now[l.Id].Count < (l.Qty - l.Returned) / 1000) ?? sale.FirstOrDefault(l => l.VariantId == tag.VariantId) ?? sale.First()).Id].Add(tag.Epc);
        return now.ToDictionary(x => x.Key, x => string.Join(',', x.Value));
    }

    public async Task<List<ClaimResult>> Link(Guid variantId, Guid storeId, string[] raw, Guid? moveId = null, bool numbered = false, DateOnly? expires = null)
    {
        var v = await db.Variants.Include(v => v.Product).FirstOrDefaultAsync(v => v.Id == variantId) ?? throw Refuse.NotFound("That product");
        // New stock that came with the company's own tags: from now on this item has one for each piece.
        if (moveId is not null && v.Product is { Kind: "standard", SoldByWeight: false }) v.Product.TrackRfid = true;
        if (!v.Product!.TrackRfid) throw new Refuse("rfid.off", v.Product.SoldByWeight ? "This item is sold by weight, so it has no single pieces to put a tag on." : "Turn on RFID for this product first.");
        if (v.Product.Serialized && moveId is not null && raw.Length > 0 && !numbered) throw new Refuse("serial.needed", "This item needs a serial number for each piece. Use Add stock instead.");
        var results = new List<ClaimResult>();
        if (raw.Any(r => !string.IsNullOrWhiteSpace(r) && Epc.Clean(r) is null)) throw new Refuse("epc.format", "A tag id is 24 to 96 letters and digits (0-9, A-F).");
        var epcs = Epc.CleanAll(raw);
        var known = await db.RfidTags.Where(t => epcs.Contains(t.Epc)).ToDictionaryAsync(t => t.Epc);
        var others = known.Values.Select(t => t.VariantId).Where(id => id != variantId).Distinct().ToList();
        var items = await db.Variants.Include(x => x.Product).Where(x => others.Contains(x.Id)).ToDictionaryAsync(x => x.Id, Named);
        var printed = await ByBarcode(epcs);
        var own = Gtin.Of(v.Barcode);
        var at = Now;
        foreach (var epc in epcs)
        {
            var tag = known.GetValueOrDefault(epc);
            var why = tag switch
            {
                null or { Status: "retired" } => null, // a retired tag may be used again
                _ when tag.VariantId == variantId => "Already linked to this product.",
                _ => $"This tag belongs to {items.GetValueOrDefault(tag.VariantId, "another product")}. Retire it there first.",
            };
            // Many makers write the item's barcode number into the tag. Then the tag itself says whether it is on the right item.
            string? note = null;
            if (why is null && Gtin.In(epc) is { } gtin && gtin != own)
                if (printed.TryGetValue(gtin, out var other) && other.Id != variantId) why = $"This is another item: {Named(other)}.";
                else if (own is not null) note = $"The tag has another barcode number: {gtin.TrimStart('0')}.";
            if (why is null)
            {
                if (tag is null) db.RfidTags.Add(tag = new RfidTag { Epc = epc });
                tag.CreatedAt = at; tag.Expires = expires; tag.PickedAt = null; tag.VariantId = variantId; tag.StoreId = storeId; tag.Status = "in-stock"; tag.SaleId = null; tag.MoveId = moveId; tag.Made = false; tag.Guessed = false; tag.Serial = ""; tag.LastSeenAt = Now; tag.ClaimedBy = null; tag.ClaimExpires = null;
            }
            results.Add(new(epc, why is null, tag?.VariantId, why, note));
        }
        return results;
    }

    private static string Named(Variant v) => $"{SalesService.Describe(v)} ({v.Sku})";

    /// <summary>The items whose barcode is written into these tags, by the number as a tag has it.</summary>
    public async Task<Dictionary<string, Variant>> ByBarcode(List<string> epcs)
    {
        var codes = epcs.Select(Gtin.In).OfType<string>().Distinct().SelectMany(Gtin.Written).ToList();
        if (codes.Count == 0) return [];
        return (await db.Variants.Include(v => v.Product).Where(v => v.Barcode != null && codes.Contains(v.Barcode)).ToListAsync()).Where(v => Gtin.Of(v.Barcode) is not null).DistinctBy(v => Gtin.Of(v.Barcode)).ToDictionary(v => Gtin.Of(v.Barcode)!);
    }

    /// <summary>How many of the pieces read have which expiry date, so stock is taken from the batches they really came from.</summary>
    public async Task<Dictionary<DateOnly, long>> Dates(List<string> epcs, Guid variantId) => epcs.Count == 0 ? [] :
        await db.RfidTags.Where(t => epcs.Contains(t.Epc) && t.VariantId == variantId && t.Expires != null).GroupBy(t => t.Expires!.Value).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N * 1000L);
}

/// <summary>The barcode number that many makers write into a tag, next to a serial number for each piece (SGTIN-96 and SGTIN-198 in the GS1 standard).</summary>
public static class Gtin
{
    // For each "partition": bits and digits of the company's number, and bits of the item's number.
    private static readonly (int Bits, int Digits, int ItemBits)[] Parts = [(40, 12, 4), (37, 11, 7), (34, 10, 10), (30, 9, 14), (27, 8, 17), (24, 7, 20), (20, 6, 24)];

    /// <summary>The 14 digits in a tag, or null when the tag has none.</summary>
    public static string? In(string epc)
    {
        if (epc.Length < 24 || epc[..2] is not ("30" or "36")) return null;
        var bits = Convert.ToUInt64(epc[..16], 16); // the first 64 bits hold all of it
        ulong Take(int from, int count) => bits >> (64 - from - count) & ((1UL << count) - 1);
        if (Take(11, 3) is var p && p > 6) return null;
        var (size, digits, itemBits) = Parts[(int)p];
        var company = Take(14, size).ToString().PadLeft(digits, '0');
        var item = Take(14 + size, itemBits).ToString().PadLeft(13 - digits, '0');
        if (company.Length != digits || item.Length != 13 - digits) return null;
        var all = item[0] + company + item[1..];
        return all.Trim('0') == "" ? null : all + Check(all);
    }

    /// <summary>A barcode as it would stand in a tag: 14 digits. Null when it is not a maker's barcode.</summary>
    public static string? Of(string? barcode) =>
        barcode is { Length: 8 or 12 or 13 or 14 } b && b.All(char.IsAsciiDigit) && b.PadLeft(14, '0') is var g && Check(g[..13]) == g[13] ? g : null;

    /// <summary>The ways such a number may be printed as a barcode.</summary>
    public static IEnumerable<string> Written(string gtin) => new[] { 14, 13, 12, 8 }.Where(n => gtin[..(14 - n)].All(c => c == '0')).Select(n => gtin[(14 - n)..]);

    private static char Check(string thirteen) => (char)('0' + (10 - thirteen.Select((c, i) => (c - '0') * (i % 2 == 0 ? 3 : 1)).Sum() % 10) % 10);
}
