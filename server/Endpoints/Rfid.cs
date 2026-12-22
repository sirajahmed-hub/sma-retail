using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

public record ReadsBody(ReadIn[] Reads);
public record LinkBody(Guid VariantId, Guid StoreId, string[] Epcs, bool AddStock = false, DateOnly? Expires = null, string? BatchNo = null);
public record LookBody(string[] Epcs, Guid? VariantId = null);
public record RangeBody(int Power, int? Antenna = null);
public record ShelfBody(Guid? StoreId);
public record GiveBody(Guid VariantId, Guid StoreId);
public record RetagBody(string Epc, string To);
public record WrittenBody(string Epc);
/// <summary>One piece in a list, with what it is and the receipt it was sold on.</summary>
public sealed class PieceRow
{
    public string Epc { get; set; } = "";
    public string Serial { get; set; } = "";
    public string Status { get; set; } = "";
    /// <summary>1 on the shelf, 0 picked by a customer, 2 sold and paid.</summary>
    public int? Flag { get; set; }
    public DateTime? PickedAt { get; set; }
    public DateOnly? Expires { get; set; }
    public bool Made { get; set; }
    public Guid StoreId { get; set; }
    public Guid VariantId { get; set; }
    public string Sku { get; set; } = "";
    public string? Barcode { get; set; }
    public string? Supplier { get; set; }
    public string Label { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Dept { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? LastSeenAt { get; set; }
    public string? Receipt { get; set; }
}
public record ReaderBody(string Name, Guid StoreId, string Purpose, Guid? TillId, bool Active, string? Address = null, string? Antennas = null, int Power = 0, int Siren = 0, string? Model = null, AntennaBody[]? Jobs = null, int? Beep = null);
/// <summary>What one antenna is for. A reader sent with these does not use its own purpose.</summary>
public record AntennaBody(int Number, string Purpose, Guid? TillId = null, int Power = 0);
public record ReaderTestBody(string? Address);
public record TagStatusBody(string[] Epcs, string Status);

public static class RfidEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        var rfid = api.MapGroup("/rfid");

        // The one address a reader needs. Anything that can send an HTTP request can be a reader.
        rfid.MapPost("/reads", (ReadsBody b, Current me, RfidService s) => s.Ingest(me.Reader!, b.Reads)).ReaderKey().RequireRateLimiting("reader");

        rfid.MapGet("/summary", async (Guid? storeId, Db db, Current me) =>
        {
            var store = me.StoreFilter(storeId);
            var counts = await db.RfidTags.Where(t => store == null || t.StoreId == store).GroupBy(t => t.Status).Select(g => new { Status = g.Key, Count = g.Count() }).ToListAsync();
            var tagged = await db.RfidTags.Where(t => (store == null || t.StoreId == store) && (t.Status == "in-stock" || t.Status == "missing")).GroupBy(t => new { t.StoreId, t.VariantId }).Select(g => new { g.Key.StoreId, g.Key.VariantId, Tags = g.Count() }).ToListAsync();
            var levels = await (from l in db.StockLevels
                                join v in db.Variants on l.VariantId equals v.Id
                                where v.Product!.TrackRfid && (store == null || l.StoreId == store)
                                select new { l.StoreId, l.VariantId, l.OnHand, v.Sku, v.Label, v.Product!.Name }).ToListAsync();
            var map = tagged.ToDictionary(t => (t.StoreId, t.VariantId), t => t.Tags);
            return new
            {
                Counts = counts,
                // 1 on the shelf, 0 picked by a customer, 2 sold and paid.
                Flags = await db.RfidTags.Where(t => t.Flag != null && (store == null || t.StoreId == store)).GroupBy(t => t.Flag).Select(g => new { Flag = g.Key, Count = g.Count() }).ToListAsync(),
                // Where the number of tags and the stock figure disagree.
                Gaps = levels.Select(l => new { l.StoreId, l.VariantId, l.Sku, l.Name, l.Label, l.OnHand, Tagged = map.GetValueOrDefault((l.StoreId, l.VariantId)) * 1000L })
                    .Where(l => l.Tagged != l.OnHand).OrderByDescending(l => Math.Abs(l.OnHand - l.Tagged)).Take(100),
            };
        }).Needs(Perm.Rfid, Perm.Stock);

        // With "made", only the pieces whose EPC was given by the system and is not on a tag yet.
        rfid.MapGet("/tags", async (Guid? storeId, string? q, string? by, string? status, int? flag, Guid? variantId, Guid? entryId, bool? made, int? page, int? size, Db db, Current me) =>
        {
            var query = Pieces(db, me.StoreFilter(storeId), q, by, status, flag, variantId, entryId);
            if (made is { } waiting) query = query.Where(p => p.Made == waiting);
            return new { Total = await query.CountAsync(), Rows = await query.Page(page, size, 200).ToListAsync() };
        }).Needs(Perm.Rfid, Perm.Stock);

        // The same list as a file, for a label printer or the app that writes the tags.
        rfid.MapGet("/tags.csv", async (Guid? storeId, string? q, string? by, string? status, int? flag, Guid? variantId, Guid? entryId, Db db, Current me) =>
        {
            var rows = await Pieces(db, me.StoreFilter(storeId), q, by, status, flag, variantId, entryId).Take(50_000).ToListAsync();
            var stores = await db.Stores.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Name);
            var text = new StringBuilder().AppendLine("EPC,Serial number,SKU,Description,Department,Store,Status,Entered,Flag,Expires");
            foreach (var r in rows)
                text.AppendLine(string.Join(',', new[] { r.Epc, r.Serial, r.Sku, r.Label == "" ? r.Name : $"{r.Name}, {r.Label}", r.Dept ?? "", stores.GetValueOrDefault(r.StoreId, ""), r.Status, r.CreatedAt.ToString("yyyy-MM-dd HH:mm", System.Globalization.CultureInfo.InvariantCulture), r.Flag?.ToString() ?? "", r.Expires?.ToString("yyyy-MM-dd") ?? "" }.Select(c => ReportEndpoints.Cell(c))));
            return Results.File(Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(text.ToString())).ToArray(), "text/csv", "epc-list.csv");
        }).Needs(Perm.Rfid, Perm.Stock);

        // What these tags are: the item and SKU of each, its flag, and what the tag itself says. Nothing is changed.
        rfid.MapPost("/look", async (LookBody b, Db db, Current me, RfidService s) =>
        {
            var epcs = Epc.CleanAll(b.Epcs);
            var tags = await db.RfidTags.AsNoTracking().Where(t => epcs.Contains(t.Epc)).ToDictionaryAsync(t => t.Epc);
            var ids = tags.Values.Select(t => t.VariantId).Distinct().ToList();
            var items = await db.Variants.AsNoTracking().Include(v => v.Product).Where(v => ids.Contains(v.Id)).ToDictionaryAsync(v => v.Id);
            var printed = await s.ByBarcode(epcs);
            var sales = tags.Values.Select(t => t.SaleId).OfType<Guid>().Distinct().ToList();
            var receipts = await db.Sales.AsNoTracking().Where(x => sales.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.ReceiptNo);
            return epcs.Select(epc =>
            {
                var t = tags.GetValueOrDefault(epc);
                var gtin = Gtin.In(epc);
                var v = t is not null ? items.GetValueOrDefault(t.VariantId) : gtin is null ? null : printed.GetValueOrDefault(gtin);
                var seen = t is null || me.SeesStore(t.StoreId);
                return new
                {
                    Epc = epc, Known = t is not null, VariantId = v?.Id, Sku = v?.Sku, Name = v?.Product!.Name, Label = v?.Label ?? "", Barcode = gtin?.TrimStart('0'),
                    Status = seen ? t?.Status : null, Flag = seen ? t?.Flag : null, Expires = seen ? t?.Expires : null, StoreId = t?.StoreId, Receipt = seen && t?.SaleId is { } sale ? receipts.GetValueOrDefault(sale) : null,
                    Right = b.VariantId is null || v is null ? (bool?)null : v.Id == b.VariantId,
                };
            });
        }).Needs(Perm.Rfid, Perm.Stock);

        // The EPCs the next pieces of an item would get. Only a look: nothing is kept for anyone.
        rfid.MapGet("/next", async (Guid variantId, int count, Db db, RfidService s) =>
        {
            if (count is < 1 or > RfidService.Most) throw new Refuse("epc.many", $"Give EPCs to at most {RfidService.Most:N0} pieces at a time.");
            var v = await db.Variants.AsNoTracking().FirstOrDefaultAsync(v => v.Id == variantId) ?? throw Refuse.NotFound("That product");
            return new { Epcs = await s.Next(v, count) };
        }).Needs(Perm.Rfid, Perm.Stock);

        // EPCs for pieces already in stock that have none. The stock figure does not change.
        rfid.MapPost("/give", async (GiveBody b, Db db, Current me, RfidService s, Audit audit) =>
        {
            me.NeedStore(b.StoreId);
            var v = await db.Variants.Include(v => v.Product).FirstOrDefaultAsync(v => v.Id == b.VariantId) ?? throw Refuse.NotFound("That product");
            var onHand = await db.StockLevels.Where(l => l.StoreId == b.StoreId && l.VariantId == v.Id).Select(l => l.OnHand).FirstOrDefaultAsync();
            var have = await db.RfidTags.CountAsync(t => t.StoreId == b.StoreId && t.VariantId == v.Id && (t.Status == "in-stock" || t.Status == "missing"));
            var without = onHand / 1000 - have;
            if (without <= 0) throw new Refuse("epc.none", "Every piece in stock already has an EPC.");
            var epcs = await s.Give(v, b.StoreId, null, (int)Math.Min(without, RfidService.Most), onHand, null);
            await audit.Write("rfid.linked", v.Sku, $"{epcs.Count} EPCs made for stock that had none", b.StoreId);
            return new { Epcs = epcs, Left = without - epcs.Count };
        }).Needs(Perm.Rfid, Perm.Stock);

        // The tag's own EPC instead of the one made here, or a new tag after one was torn off. The piece stays the same piece.
        rfid.MapPost("/retag", async (RetagBody b, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            var to = Epc.Clean(b.To) ?? throw new Refuse("epc.format", "That is not an EPC. It is 24 letters and digits (0-9, A-F).");
            var old = await db.RfidTags.FindAsync(Epc.Clean(b.Epc) ?? "") ?? throw Refuse.NotFound("That EPC");
            me.NeedStore(old.StoreId);
            if (old.Status is not ("in-stock" or "missing")) throw new Refuse("epc.status", "Only a piece in stock can get another EPC.");
            if (await db.RfidTags.FindAsync(to) is { } taken) throw new Refuse("epc.taken", taken.VariantId == old.VariantId ? "That EPC already belongs to another piece of this item." : "That EPC already belongs to another item.");
            db.RfidTags.Remove(old);
            await db.SaveChangesAsync();
            db.RfidTags.Add(new RfidTag { Epc = to, Serial = old.Serial, VariantId = old.VariantId, StoreId = old.StoreId, Status = "in-stock", MoveId = old.MoveId, CreatedAt = old.CreatedAt, Expires = old.Expires, PickedAt = old.PickedAt, LastSeenAt = clock.GetUtcNow().UtcDateTime });
            await audit.Write("rfid.retagged", old.Epc, $"Now {to}", old.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Rfid, Perm.Stock);

        // The handheld has written an EPC that was made here onto a tag. From now on a reader can find that piece.
        rfid.MapPost("/written", async (WrittenBody b, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            var tag = await db.RfidTags.FindAsync(Epc.Clean(b.Epc) ?? "") ?? throw Refuse.NotFound("That EPC");
            me.NeedStore(tag.StoreId);
            if (tag.Status is not ("in-stock" or "missing")) throw new Refuse("epc.status", "Only a piece in stock can get a tag.");
            if (tag.LastSeenAt is not null) throw new Refuse("epc.written", "This EPC is already on a tag. Two tags with the same EPC count as one piece, so write another EPC on this one.", 409);
            tag.Status = "in-stock"; tag.LastSeenAt = clock.GetUtcNow().UtcDateTime;
            await audit.Write("rfid.written", tag.Epc, "Written on a tag", tag.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Rfid);

        // Where the handheld app finds this server, and the code of its certificate. It is shown as a QR code for the app to scan.
        rfid.MapGet("/handheld", (Handhelds handhelds, IDataProtectionProvider protection) =>
            new { handhelds.On, Urls = handhelds.Urls(), Code = handhelds.On ? handhelds.Code(protection) : null }).Needs(Perm.Rfid, Perm.Stock);

        // With AddStock, each newly linked tag is also one more item in stock. A tag read twice is refused the second time, so it cannot count twice.
        rfid.MapPost("/link", async (LinkBody b, Db db, Current me, RfidService s, StockService stock, Audit audit) =>
        {
            me.NeedStore(b.StoreId);
            if (b.AddStock)
            {
                me.Need(Perm.Stock);
                if (b.Expires is null && await db.Variants.AnyAsync(v => v.Id == b.VariantId && v.Product!.TrackExpiry)) throw new Refuse("rfid.expiry", "This item needs an expiry date. Type it first, then read the tags.");
            }
            var entry = b.AddStock ? Guid.CreateVersion7() : (Guid?)null;
            var r = await s.Link(b.VariantId, b.StoreId, b.Epcs ?? [], entry, expires: b.Expires);
            if (r.Count(x => x.Ok) is > 0 and var n)
            {
                if (b.AddStock) await stock.Move(b.StoreId, b.VariantId, n * 1000L, "adjust", null, me.UserId, "Added by RFID tag", batchNo: Common.Text(b.BatchNo, "The batch number", 40, false), expires: b.Expires, id: entry);
                // These pieces were here already under an EPC the system had made. The tag's own EPC takes its place.
                await s.Settle(b.StoreId, b.VariantId, entry, erase: true);
                await audit.Write(b.AddStock ? "rfid.added" : "rfid.linked", b.VariantId.ToString(), $"{n} tags", b.StoreId);
            }
            return r;
        }).Needs(Perm.Rfid);

        // All that customers put back or left in a trolley, at the end of the day. What is in a till's cart right now stays as it is.
        rfid.MapPost("/shelf", async (ShelfBody b, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            var store = me.StoreFilter(b.StoreId);
            var now = clock.GetUtcNow().UtcDateTime;
            var tags = await db.RfidTags.Where(t => t.Flag == 0 && (store == null || t.StoreId == store) && (t.ClaimedBy == null || t.ClaimExpires < now)).ToListAsync();
            foreach (var t in tags) t.PickedAt = null;
            await audit.Write("rfid.status", "back on the shelf", $"{tags.Count} tags: {string.Join(' ', tags.Take(20).Select(t => t.Epc))}", store);
            return new { Changed = tags.Count };
        }).Needs(Perm.Rfid, Perm.Stock);

        rfid.MapPost("/status", async (TagStatusBody b, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            if (b.Status is not ("in-stock" or "picked" or "missing" or "retired")) throw new Refuse("rfid.status", "That status cannot be set by hand.");
            var epcs = Epc.CleanAll(b.Epcs);
            var tags = await db.RfidTags.Where(t => epcs.Contains(t.Epc)).ToListAsync();
            foreach (var t in tags)
            {
                me.NeedStore(t.StoreId);
                if (t.Status is "sold" && b.Status != "retired") throw new Refuse("rfid.sold", "A sold tag comes back to stock only through a return.");
                t.Status = b.Status == "picked" ? "in-stock" : b.Status;
                t.PickedAt = b.Status == "picked" ? t.PickedAt ?? clock.GetUtcNow().UtcDateTime : null;
            }
            await audit.Write("rfid.status", b.Status, $"{tags.Count} tags: {string.Join(' ', tags.Take(20).Select(t => t.Epc))}");
            return new { Changed = tags.Count };
        }).Needs(Perm.Rfid);

        rfid.MapGet("/readers", async (Db db, Current me, ReaderLinks links) =>
        {
            var tills = await db.Tills.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Name);
            return (await Spot.Of(db, db.RfidReaders.Where(r => r.RemovedAt == null && (me.User!.StoreId == null || r.StoreId == me.User.StoreId)))).GroupBy(x => x.Reader.Id).Select(g => (g.First().Reader, Spots: g.Select(x => x.Spot).ToList()))
                .Select(x => new
                {
                    x.Reader.Id, x.Reader.Name, x.Reader.StoreId, x.Reader.Purpose, x.Reader.TillId, x.Reader.Active, x.Reader.LastSeenAt, x.Reader.Address, x.Reader.Antennas, x.Reader.Power, x.Reader.Siren, x.Reader.Beep, x.Reader.Model,
                    // A whole reader that sends by itself counts as one antenna.
                    Jobs = x.Spots.Select(s => new { Number = Math.Max(1, s.Antenna), s.Purpose, s.TillId, Till = s.TillId is { } t ? tills.GetValueOrDefault(t) : null, s.Power }),
                    State = x.Reader.Active && x.Reader.Address != "" ? links.State(x.Reader.Id) : null,
                });
        }).Needs(Perm.Rfid, Perm.Stock);

        // Tries a D2184B before it is saved. It waits for the reader, so it must not hold up anyone's change.
        rfid.MapPost("/readers/test", async (ReaderTestBody b, Db db, ReaderLinks links, CancellationToken stop) =>
        {
            var address = D2184Reader.CleanAddress(b.Address) ?? throw BadAddress();
            // The reader talks to one program at a time, so one that is connected already speaks for itself.
            if (await db.RfidReaders.AsNoTracking().FirstOrDefaultAsync(r => r.Address == address && r.Active, stop) is { } mine && links.State(mine.Id) is { Kind: "on" } state)
                return new { Ok = true, Text = state.Text + (state.Plugged is { Length: > 0 } p ? $" Antennas connected: {string.Join(", ", p)}." : ""), Tags = (int?)null, Antennas = state.Plugged?.ToList() };
            try
            {
                using var reader = await D2184Reader.Connect(address, stop);
                var firmware = await reader.Firmware(stop);
                var (found, tags) = (new List<int>(), new HashSet<string>());
                for (var antenna = 1; antenna <= 4; antenna++)
                {
                    if (await reader.Read(antenna, stop) is not { } reads) continue;
                    found.Add(antenna);
                    foreach (var r in reads) tags.Add(r.Epc);
                }
                return new { Ok = found.Count > 0, Text = $"The reader answers. Firmware {firmware}. " + (found.Count > 0 ? $"Antennas connected: {string.Join(", ", found)}. Tags in front of it now: {tags.Count}." : "No antenna is connected to it."), Tags = (int?)tags.Count, Antennas = (List<int>?)found };
            }
            catch (ReaderProblem e) { return new { Ok = false, Text = e.Message, Tags = (int?)null, Antennas = (List<int>?)null }; }
        }).Needs(Perm.Rfid).RequireRateLimiting("signin").WithMetadata(new OwnTransaction());

        rfid.MapPost("/readers", async (ReaderBody b, Db db, Current me, Audit audit, ReaderLinks links, HttpContext ctx) =>
        {
            ctx.Response.OnCompleted(() => { links.Changed(); return Task.CompletedTask; }); // by then it is saved
            var r = new RfidReader();
            await Fill(r, b, db, me);
            var key = Secrets.NewToken();
            r.KeyHash = Secrets.HashToken(key);
            db.RfidReaders.Add(r);
            await audit.Write("reader.added", r.Name, await Plan(r, db), r.StoreId);
            return new { r.Id, Key = key }; // shown once, never stored
        }).Needs(Perm.Rfid);

        rfid.MapPut("/readers/{id:guid}", async (Guid id, ReaderBody b, Db db, Current me, Audit audit, ReaderLinks links, HttpContext ctx) =>
        {
            ctx.Response.OnCompleted(() => { links.Changed(); return Task.CompletedTask; });
            var r = await db.RfidReaders.FirstOrDefaultAsync(r => r.Id == id && r.RemovedAt == null) ?? throw Refuse.NotFound("That reader");
            me.NeedStore(r.StoreId);
            await Fill(r, b, db, me);
            await audit.Write("reader.changed", r.Name, $"{await Plan(r, db)}, {(r.Active ? "on" : "off")}", r.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Rfid);

        // Out of the list: its line is closed, its key stops working, and its antennas are free. Old door alarms keep its name.
        rfid.MapDelete("/readers/{id:guid}", async (Guid id, Db db, Current me, Audit audit, ReaderLinks links, TimeProvider clock, HttpContext ctx) =>
        {
            ctx.Response.OnCompleted(() => { links.Changed(); return Task.CompletedTask; });
            var r = await db.RfidReaders.FirstOrDefaultAsync(r => r.Id == id && r.RemovedAt == null) ?? throw Refuse.NotFound("That reader");
            me.NeedStore(r.StoreId);
            await audit.Write("reader.removed", r.Name, await Plan(r, db), r.StoreId);
            db.RfidAntennas.RemoveRange(await db.RfidAntennas.Where(a => a.ReaderId == id).ToListAsync());
            (r.Active, r.TillId, r.RemovedAt) = (false, null, clock.GetUtcNow().UtcDateTime);
            return Results.NoContent();
        }).Needs(Perm.Rfid);

        // How far it reads, changed while tags are being read. A door's range is part of its set-up.
        rfid.MapPost("/readers/{id:guid}/range", async (Guid id, RangeBody b, Db db, Current me, ReaderLinks links, HttpContext ctx) =>
        {
            ctx.Response.OnCompleted(() => { links.Changed(); return Task.CompletedTask; });
            var r = await db.RfidReaders.FirstOrDefaultAsync(r => r.Id == id && r.RemovedAt == null) ?? throw Refuse.NotFound("That reader");
            me.NeedStore(r.StoreId);
            if (r.Address == "") throw new Refuse("reader.range", "Set the range of this reader on the reader itself.");
            var own = await db.RfidAntennas.Where(a => a.ReaderId == id).ToListAsync();
            var these = own.Where(a => b.Antenna is null || a.Number == b.Antenna).ToList();
            if (own.Count > 0 && these.Count == 0) throw Refuse.NotFound("That antenna");
            if (own.Count == 0 ? r.Purpose == "door" : these.Any(a => a.Purpose == "door")) me.Need(Perm.Rfid);
            foreach (var a in these) a.Power = Dbm(b.Power);
            // An antenna without a range of its own would now send as strongly as this one.
            if (b.Power > 0) foreach (var a in own.Where(a => a.Power == 0)) a.Power = Usual;
            if (own.Count == 0 || these.Contains(own.MinBy(a => a.Number)!)) r.Power = Dbm(b.Power);
            return Results.NoContent();
        }).Needs(Perm.Rfid, Perm.Stock);

        // Switches the siren on for a moment, to hear that the port and the wiring are right.
        rfid.MapPost("/readers/{id:guid}/siren", async (Guid id, Db db, Current me, ReaderLinks links) =>
        {
            var r = await db.RfidReaders.AsNoTracking().FirstOrDefaultAsync(r => r.Id == id && r.RemovedAt == null) ?? throw Refuse.NotFound("That reader");
            me.NeedStore(r.StoreId);
            if (r.Siren == 0) throw new Refuse("reader.siren", "Choose the port of the siren first, and save.");
            if (!r.Active || links.State(id) is not { Kind: "on" or "problem", Missing: not null }) throw new Refuse("reader.offline", "The reader is not connected, so it cannot switch anything.", 409);
            links.Ring(id);
            var ports = ReaderLinks.Ports(r.Siren);
            return new { Text = $"Port{(ports.Length > 1 ? "s" : "")} {string.Join(" and ", ports)} {(ports.Length > 1 ? "are" : "is")} on for 10 seconds." };
        }).Needs(Perm.Rfid).RequireRateLimiting("signin");

        rfid.MapPost("/readers/{id:guid}/key", async (Guid id, Db db, Current me, Audit audit) =>
        {
            var r = await db.RfidReaders.FirstOrDefaultAsync(r => r.Id == id && r.RemovedAt == null) ?? throw Refuse.NotFound("That reader");
            me.NeedStore(r.StoreId);
            var key = Secrets.NewToken();
            r.KeyHash = Secrets.HashToken(key);
            await audit.Write("reader.newkey", r.Name, "", r.StoreId);
            return new { Key = key };
        }).Needs(Perm.Rfid);

        // A scan. The first call says when it began and the next ones ask for everything heard from then on.
        rfid.MapGet("/readers/{id:guid}/reads", async (Guid id, long? from, int? antenna, Db db, Current me, RfidFeed feed, ReaderLinks links, TimeProvider clock) =>
        {
            var r = await db.RfidReaders.AsNoTracking().FirstOrDefaultAsync(r => r.Id == id && r.RemovedAt == null) ?? throw Refuse.NotFound("That reader");
            me.NeedStore(r.StoreId);
            var at = clock.GetUtcNow().ToUnixTimeMilliseconds();
            var places = Spot.Of(r, await db.RfidAntennas.AsNoTracking().Where(a => a.ReaderId == id).ToListAsync()).Where(s => antenna is null || s.Key == id || s.Antenna == antenna).Select(s => s.Key).Distinct().ToList();
            var heard = from is { } f ? feed.Heard(places, DateTimeOffset.FromUnixTimeMilliseconds(Math.Clamp(f, 0, at)).UtcDateTime) : [];
            return new { At = at, Reads = heard.Select(epc => new { Epc = epc }), State = r.Active && r.Address != "" ? links.State(id) : null };
        }).Needs(Perm.Rfid, Perm.Stock);

        rfid.MapGet("/alerts", async (Guid? storeId, bool? open, Db db, Current me) =>
        {
            var store = me.StoreFilter(storeId);
            return await (from a in db.RfidAlerts.AsNoTracking()
                          where (store == null || a.StoreId == store) && (open != true || a.ClearedAt == null)
                          orderby a.ClearedAt != null, a.At descending
                          select new { a.Id, a.StoreId, a.Epc, a.At, a.ClearedAt, Flag = db.RfidTags.Where(t => t.Epc == a.Epc).Select(t => t.Flag).FirstOrDefault(), Reader = db.RfidReaders.Where(r => r.Id == a.ReaderId).Select(r => r.Name).FirstOrDefault() + (a.Antenna > 0 ? ", antenna " + a.Antenna : ""),
                              Product = db.Variants.Where(v => v.Id == a.VariantId).Select(v => v.Product!.Name + (v.Label == "" ? "" : ", " + v.Label)).FirstOrDefault() }).Take(100).ToListAsync();
        }).Needs(Perm.Rfid, Perm.Stock);

        rfid.MapPost("/alerts/{id:guid}/clear", async (Guid id, Db db, Current me, TimeProvider clock) =>
        {
            var a = await db.RfidAlerts.FindAsync(id) ?? throw Refuse.NotFound("That alert");
            me.NeedStore(a.StoreId);
            a.ClearedAt ??= clock.GetUtcNow().UtcDateTime;
            a.ClearedBy ??= me.UserId;
            return Results.NoContent();
        }).Needs(Perm.Rfid, Perm.Stock);
    }

    private static IQueryable<PieceRow> Pieces(Db db, Guid? store, string? q, string? by, string? status, int? flag, Guid? variantId, Guid? entryId)
    {
        var found = from t in db.RfidTags.AsNoTracking()
                    join v in db.Variants on t.VariantId equals v.Id
                    where (store == null || t.StoreId == store) && (status == null || status == "" || t.Status == status) && (flag == null || t.Flag == flag) && (variantId == null || t.VariantId == variantId) && (entryId == null || t.MoveId == entryId)
                    select new { t, v };
        if (by == "epc" && !string.IsNullOrWhiteSpace(q))
        {
            var (epc, serial) = Common.PieceLike(q);
            found = found.Where(x => EF.Functions.Like(x.t.Epc, epc) || EF.Functions.Like(x.t.Serial, serial));
        }
        else if (by is "code" or "sku" or "barcode" or "dept" or "name" or "supplier" && !string.IsNullOrWhiteSpace(q))
        {
            var items = db.Variants.Matching(db, q, by).Select(v => v.Id);
            found = found.Where(x => items.Contains(x.v.Id));
        }
        else foreach (var w in Common.Words(q))
        {
            var like = Common.Like(w);
            found = found.Where(x => EF.Functions.Like(x.t.Epc, like) || EF.Functions.Like(x.t.Serial, like) || EF.Functions.Like(x.v.Sku, like) || EF.Functions.Like(x.v.Label, like) || EF.Functions.Like(x.v.Product!.Name, like)
                || db.Categories.Any(c => c.Id == x.v.Product!.CategoryId && EF.Functions.Like(c.Name, like)));
        }
        // What is searched in also puts the list in order. Without it, what was read last comes first.
        var sorted = (by switch
        {
            "sku" or "code" => found.OrderBy(x => x.v.Sku), "barcode" => found.InOrder(x => x.v.Barcode), "epc" => found.OrderBy(x => x.t.Epc),
            "dept" => found.InOrder(x => db.Categories.Where(c => c.Id == x.v.Product!.CategoryId).Select(c => c.Name).FirstOrDefault()).ThenBy(x => x.v.Product!.Name),
            "supplier" => found.InOrder(x => db.Suppliers.Where(s => s.Id == x.v.Product!.SupplierId).Select(s => s.Name).FirstOrDefault()).ThenBy(x => x.v.Product!.Name),
            "name" => found.OrderBy(x => x.v.Product!.Name).ThenBy(x => x.v.Label),
            _ => found.OrderByDescending(x => x.t.LastSeenAt ?? x.t.CreatedAt),
        }).ThenByDescending(x => x.t.LastSeenAt ?? x.t.CreatedAt).ThenBy(x => x.t.Epc);
        return from x in sorted
               select new PieceRow
               {
                   Epc = x.t.Epc, Serial = x.t.Serial, Status = x.t.Status, Flag = x.t.Flag, PickedAt = x.t.PickedAt, Expires = x.t.Expires, Made = x.t.Made && x.t.LastSeenAt == null, StoreId = x.t.StoreId, VariantId = x.t.VariantId, Sku = x.v.Sku, Label = x.v.Label, Name = x.v.Product!.Name,
                   Barcode = x.v.Barcode, Supplier = db.Suppliers.Where(s => s.Id == x.v.Product!.SupplierId).Select(s => s.Name).FirstOrDefault(),
                   Dept = db.Categories.Where(c => c.Id == x.v.Product!.CategoryId).Select(c => c.Name).FirstOrDefault(), CreatedAt = x.t.CreatedAt, LastSeenAt = x.t.LastSeenAt,
                   Receipt = db.Sales.Where(s => s.Id == x.t.SaleId).Select(s => s.ReceiptNo).FirstOrDefault(),
               };
    }

    private static async Task Fill(RfidReader r, ReaderBody b, Db db, Current me)
    {
        me.NeedStore(b.StoreId);
        var jobs = (b.Jobs ?? []).OrderBy(j => j.Number).ToList();
        if (b.Jobs is not null)
        {
            if (jobs.Count == 0) throw new Refuse("reader.antennas", "Choose what at least one antenna is for.");
            var most = !string.IsNullOrWhiteSpace(b.Address) || b.Model == "U300-4" ? 4 : b.Model == "U300" ? 8 : 16;
            if (jobs.Any(j => j.Number < 1 || j.Number > most) || jobs.DistinctBy(j => j.Number).Count() < jobs.Count) throw new Refuse("reader.antennas", $"This reader has antennas 1 to {most}, and each has one place.");
            if (jobs.Any(j => j.Power > 0) && jobs.Any(j => j.Power == 0)) throw new Refuse("reader.power", "Choose the range of every antenna.");
            b = b with { Purpose = jobs[0].Purpose, TillId = jobs[0].TillId, Antennas = string.Join(',', jobs.Select(j => j.Number)), Power = jobs[0].Power };
        }
        var works = jobs.Count > 0 ? jobs : [new(1, b.Purpose, b.TillId, b.Power)];
        if (works.Any(j => j.Purpose is not ("till" or "stock" or "shelf" or "trolley" or "door"))) throw new Refuse("reader.purpose", "Choose what the reader is for.");
        var tills = works.Where(j => j.Purpose == "till").Select(j => j.TillId ?? Guid.Empty).Distinct().ToList();
        if (await db.Tills.CountAsync(t => tills.Contains(t.Id) && t.StoreId == b.StoreId) < tills.Count) throw new Refuse("reader.till", "Choose the till this reader belongs to.");
        r.Name = Common.Text(b.Name, "The reader name", 60);
        r.StoreId = b.StoreId; r.Purpose = b.Purpose; r.TillId = b.Purpose == "till" ? b.TillId : null; r.Active = b.Active;
        r.Address = string.IsNullOrWhiteSpace(b.Address) ? "" : D2184Reader.CleanAddress(b.Address) ?? throw BadAddress();
        r.Model = r.Address == "" && b.Model is "U300" or "U300-4" ? b.Model : ""; // with 8 or with 4 antennas
        r.Siren = works.All(j => j.Purpose != "door") || r.Address == "" ? 0 : b.Siren is 0 or 3 or 4 or ReaderLinks.BothPorts ? b.Siren : throw new Refuse("reader.siren", "A siren is on port 3 or 4 of the reader.");
        r.Beep = r.Address == "" ? null : b.Beep is null or 0 or 1 or 2 ? b.Beep : throw new Refuse("reader.beep", "Choose when the reader beeps.");
        if (r.Address == "" && works.Any(j => j.Purpose == "shelf")) throw new Refuse("reader.shelf", "A shelf reader must be a D2184B on a cable. It has to look all the time to notice that something was taken.");
        await Place(r, jobs, db);
        if (r.Address == "") { r.Antennas = b.Jobs is null ? "1" : b.Antennas!; return; }
        if (r.Active && await db.RfidReaders.Where(x => x.Address == r.Address && x.Active && x.Id != r.Id).Join(db.Stores, x => x.StoreId, s => s.Id, (x, s) => new { x.Name, Store = s.Name }).FirstOrDefaultAsync() is { } other)
            throw new Refuse("reader.address", $"This reader is connected already, as \"{other.Name}\" at {other.Store}. Press Cancel and open it in the list to change it.", 409);
        var antennas = (b.Antennas ?? "1").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Distinct().Order().ToArray();
        if (antennas.Length == 0 || antennas.Any(a => a is not ("1" or "2" or "3" or "4"))) throw new Refuse("reader.antennas", "Choose at least one antenna, from 1 to 4.");
        r.Antennas = string.Join(',', antennas); r.Power = Dbm(b.Power);
    }

    /// <summary>Keeps the antennas that were there, so what lies before one is not told again only because another was changed.</summary>
    private static async Task Place(RfidReader r, List<AntennaBody> jobs, Db db)
    {
        var there = await db.RfidAntennas.Where(a => a.ReaderId == r.Id).ToListAsync();
        db.RfidAntennas.RemoveRange(there.Where(a => jobs.All(j => j.Number != a.Number)));
        foreach (var j in jobs)
        {
            var a = there.Find(a => a.Number == j.Number);
            if (a is null) db.RfidAntennas.Add(a = new RfidAntenna { ReaderId = r.Id, Number = j.Number });
            a.Purpose = j.Purpose; a.TillId = j.Purpose == "till" ? j.TillId : null; a.Power = r.Address == "" ? 0 : Dbm(j.Power);
        }
    }

    /// <summary>For the audit log: "192.168.0.178:4001. Antenna 1: LHR till 1, antenna 2: door".</summary>
    private static async Task<string> Plan(RfidReader r, Db db)
    {
        await db.SaveChangesAsync();
        var spots = Spot.Of(r, await db.RfidAntennas.Where(a => a.ReaderId == r.Id).ToListAsync());
        if (spots[0].Key == r.Id) return (r.Purpose + " " + r.Address).Trim();
        var tills = await db.Tills.AsNoTracking().Where(t => t.StoreId == r.StoreId).ToDictionaryAsync(t => t.Id, t => t.Name);
        var each = string.Join(", ", spots.Select(s => $"antenna {s.Antenna}: {(s.TillId is { } t ? tills.GetValueOrDefault(t, "till") : s.Purpose)}"));
        return r.Address == "" ? each : $"{r.Address}, {each}";
    }

    /// <summary>The range of an antenna nobody chose one for, in dBm.</summary>
    private const int Usual = 26;
    private static int Dbm(int power) => power is 0 or (>= 20 and <= 33) ? power : throw new Refuse("reader.power", "The power is between 20 and 33 dBm.");

    private static Refuse BadAddress() => new("reader.address", "Enter the reader's address on your own network, such as 192.168.0.178:4001, or its serial port, such as COM3.");
}
