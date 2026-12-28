using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

/// <summary>Epcs: which pieces leave, when their tags are known.</summary>
public record AdjustBody(Guid StoreId, Guid VariantId, long Qty, string Reason, string[]? Epcs = null);
/// <param name="Pieces">Pieces whose EPC or serial number was read or typed.</param>
/// <param name="Make">How many more pieces get a new EPC from the system.</param>
public record AddBody(Guid StoreId, Guid VariantId, long Qty, string Reason, PieceIn[]? Pieces = null, int Make = 0, DateOnly? Expires = null, string? BatchNo = null);
public record CountStart(Guid StoreId, string Name, Guid? CategoryId);
public record CountLine(Guid VariantId, long Counted);
public record CountRfid(string[] Epcs);
public record TransferLineBody(Guid VariantId, long Qty, string[]? Epcs);
public record TransferBody(Guid FromStoreId, Guid ToStoreId, TransferLineBody[] Lines);
public record PoLineBody(Guid VariantId, long Qty, long UnitCost);
public record PoBody(Guid StoreId, Guid SupplierId, DateOnly? Expected, PoLineBody[] Lines);
public record ReceiveLine(Guid LineId, long Qty, string? BatchNo, DateOnly? Expires, string[]? Epcs = null, int Make = 0, PieceIn[]? Pieces = null);
/// <param name="Extra">Shipping and other costs to spread over these items. They go into the average cost, not into what the supplier is owed.</param>
/// <param name="Flag">Tick the items that came in, to print their labels.</param>
public record ReceiveBody(ReceiveLine[] Lines, string Invoice, DateOnly? Due, long Extra = 0, bool Flag = false, bool UnflagOthers = false);
public record PaySupplier(Guid StoreId, Guid AccountId, long Amount, string? Reference, DateOnly Date);

public static class StockEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        var stock = api.MapGroup("/stock");

        stock.MapGet("", async (string? q, string? by, Guid? storeId, Guid? categoryId, string? show, int? page, int? size, Db db, Current me, TimeProvider clock, SettingsStore settings) =>
        {
            var store = me.StoreFilter(storeId);
            var limits = await settings.Limits();
            long low = limits.Low, high = limits.High;
            var soon = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime).AddDays(30);
            // Searching for one piece: show its own EPC, and only the store it belongs to.
            var (piece, serial) = string.IsNullOrWhiteSpace(q) ? (null, null) : by == "epc" || (string.IsNullOrEmpty(by) && Common.EpcPart(q).Length >= 8) ? Common.PieceLike(q) : (null, null);
            var onlyPieces = by == "epc" && piece is not null;
            var firstEpc = by == "epc";
            var items = await db.Variants.AsNoTracking().Where(v => v.Active && v.Product!.Active && v.Product.Kind == "standard" && (categoryId == null || v.Product.CategoryId == categoryId)).Typed(db, q, by);
            var query = from v in items
                        from s in db.Stores
                        where v.Active && v.Product!.Active && v.Product.Kind == "standard" && s.Active && (store == null || s.Id == store) && (categoryId == null || v.Product.CategoryId == categoryId)
                        let onHand = db.StockLevels.Where(l => l.VariantId == v.Id && l.StoreId == s.Id).Select(l => l.OnHand).FirstOrDefault()
                        let known = db.StockLevels.Any(l => l.VariantId == v.Id && l.StoreId == s.Id)
                        let expires = db.Batches.Where(b => b.VariantId == v.Id && b.StoreId == s.Id && b.Remaining > 0).Min(b => (DateOnly?)b.Expires)
                        // The lowest EPC of each status. Asked for both at once, the database reads through all the tags.
                        let stocked = db.RfidTags.Where(t => t.VariantId == v.Id && t.StoreId == s.Id && t.Status == "in-stock").OrderBy(t => t.Epc).Select(t => t.Epc).FirstOrDefault()
                        let lost = db.RfidTags.Where(t => t.VariantId == v.Id && t.StoreId == s.Id && t.Status == "missing").OrderBy(t => t.Epc).Select(t => t.Epc).FirstOrDefault()
                        where !onlyPieces || db.RfidTags.Any(t => t.VariantId == v.Id && t.StoreId == s.Id && (EF.Functions.Like(t.Epc, piece) || EF.Functions.Like(t.Serial, serial)))
                        where show == null || show == "" || (show == "in" && onHand > 0) || (show == "out" && onHand <= 0) || (show == "low" && known && (onHand < low || (v.ReorderPoint > 0 && onHand <= v.ReorderPoint))) || (show == "high" && high > 0 && onHand > high) || (show == "negative" && onHand < 0) || (show == "expiring" && expires <= soon)
                        select new
                        {
                            v.Barcode, Supplier = db.Suppliers.Where(x => x.Id == v.Product!.SupplierId).Select(x => x.Name).FirstOrDefault(),
                            v.Id, v.ProductId, Photo = db.Photos.Where(p => p.OwnerId == v.ProductId).Select(p => (DateTime?)p.ChangedAt).FirstOrDefault(), StoreId = s.Id, Store = s.Name, v.Product!.Name, v.Label, v.Sku, v.Product!.Unit, v.Price, OnHand = onHand, Known = known, v.ReorderPoint, v.ReorderQty, Expires = expires, v.Product!.TrackRfid, v.Product!.SoldByWeight, v.Product!.Serialized, v.Bin,
                            Epcs = db.RfidTags.Count(t => t.VariantId == v.Id && t.StoreId == s.Id && (t.Status == "in-stock" || t.Status == "missing")),
                            Epc = piece == null && !firstEpc ? null : piece == null ? (stocked == null || (lost != null && string.Compare(lost, stocked) < 0) ? lost : stocked) : db.RfidTags.Where(t => t.VariantId == v.Id && t.StoreId == s.Id && (EF.Functions.Like(t.Epc, piece) || EF.Functions.Like(t.Serial, serial))).OrderBy(t => t.Epc).Select(t => t.Serial == "" ? t.Epc : t.Epc + " · " + t.Serial).FirstOrDefault(),
                            Category = db.Categories.Where(c => c.Id == v.Product!.CategoryId).Select(c => c.Name).FirstOrDefault(),
                        };
            // What is searched in also puts the list in order.
            var epcs = db.RfidTags.Where(t => t.Status == "in-stock" || t.Status == "missing").GroupBy(t => new { t.VariantId, t.StoreId }).Select(g => new { g.Key.VariantId, g.Key.StoreId, Epc = g.Min(t => t.Epc) });
            var sorted = by == "epc" && piece is null
                ? from r in query join e in epcs on new { VariantId = r.Id, r.StoreId } equals new { e.VariantId, e.StoreId } into found from e in found.DefaultIfEmpty() orderby e.Epc == null, e.Epc, r.Name, r.Sku, r.Store select r
                : (by switch
            {
                "sku" or "code" => query.OrderBy(r => r.Sku), "barcode" => query.InOrder(r => r.Barcode), "dept" => query.InOrder(r => r.Category), "supplier" => query.InOrder(r => r.Supplier),
                _ => query.OrderBy(r => r.Name),
            }).ThenBy(r => r.Name).ThenBy(r => r.Sku).ThenBy(r => r.Store);
            // Limits, so the page marks each line by the same rule as the notices.
            return new { Total = await query.CountAsync(), Rows = await sorted.Page(page, size, 100).ToListAsync(), Limits = limits };
        }).Needs(Perm.Stock, Perm.Purchasing, Perm.Reports);

        // The figures above the list. Counted the same way as the list, so each one opens exactly that many lines.
        stock.MapGet("/summary", async (Guid? storeId, Db db, Current me, SettingsStore settings) =>
        {
            var store = me.StoreFilter(storeId);
            var limits = await settings.Limits();
            var lines = await (from v in db.Variants.AsNoTracking()
                               from s in db.Stores
                               where v.Active && v.Product!.Active && v.Product.Kind == "standard" && s.Active && (store == null || s.Id == store)
                               select new { v.ReorderPoint, Level = db.StockLevels.Where(l => l.VariantId == v.Id && l.StoreId == s.Id).Select(l => new { l.OnHand, l.AvgCost }).FirstOrDefault() }).ToListAsync();
            var rows = lines.Select(x => (x.ReorderPoint, OnHand: x.Level?.OnHand ?? 0, Cost: x.Level?.AvgCost ?? 0, Known: x.Level is not null)).ToList();
            return new
            {
                Items = rows.Count, In = rows.Count(x => x.OnHand > 0), Out = rows.Count(x => x.OnHand <= 0), Low = rows.Count(x => x.Known && (x.OnHand < limits.Low || (x.ReorderPoint > 0 && x.OnHand <= x.ReorderPoint))),
                High = rows.Count(x => limits.High > 0 && x.OnHand > limits.High),
                Value = me.Can(Perm.Cost) ? rows.Where(x => x.OnHand > 0).Sum(x => StockService.Value(x.OnHand, x.Cost)) : (long?)null,
            };
        }).Needs(Perm.Stock, Perm.Purchasing, Perm.Reports);

        stock.MapGet("/moves", async (Guid variantId, Guid? storeId, Db db, Current me) =>
        {
            var store = me.StoreFilter(storeId);
            return await db.StockMoves.AsNoTracking().Where(m => m.VariantId == variantId && (store == null || m.StoreId == store)).OrderByDescending(m => m.At).Take(100)
                .Select(m => new { m.Id, m.At, m.Kind, m.Qty, m.Note, Store = db.Stores.Where(s => s.Id == m.StoreId).Select(s => s.Name).FirstOrDefault(), By = db.Users.Where(u => u.Id == m.UserId).Select(u => u.FullName).FirstOrDefault(),
                    Receipt = db.Sales.Where(s => s.Id == m.RefId).Select(s => s.ReceiptNo).FirstOrDefault() }).ToListAsync();
        }).Needs(Perm.Stock, Perm.Reports);

        stock.MapPost("/adjust", async (AdjustBody b, Db db, Current me, StockService s, RfidService rfid, Audit audit) =>
        {
            me.NeedStore(b.StoreId);
            var reason = Common.Text(b.Reason, "A reason", 200);
            if (b.Qty == 0 || Math.Abs(b.Qty) > 1_000_000_000) throw new Refuse("field.quantity", "Enter how many to add or take away.");
            var v = await Single(db, b.VariantId);
            var level = await s.Level(b.StoreId, v.Id);
            if (level.OnHand + b.Qty < 0) throw new Refuse("stock.insufficient", $"There are only {Money.ShowQty(level.OnHand)} in stock.");
            // The tags of the pieces that leave come off, so they can go on something else. When nothing is left, that is all of them.
            var leaving = b.Epcs is { Length: > 0 } ? await rfid.Leaving(b.StoreId, v.Id, b.Epcs, -b.Qty) : [];
            var entry = Guid.CreateVersion7();
            await s.Move(b.StoreId, v.Id, b.Qty, "adjust", null, me.UserId, reason, id: entry,
                read: leaving.Where(t => t.Expires != null).GroupBy(t => t.Expires!.Value).ToDictionary(g => g.Key, g => g.Count() * 1000L));
            leaving.ForEach(RfidService.Free);
            var free = leaving.Count + (b.Qty < 0 && level.OnHand == 0 ? (await rfid.Free([v.Id], b.StoreId)).GetValueOrDefault(v.Id) : 0);
            await rfid.Settle(b.StoreId, v.Id, entry);
            await audit.Write("stock.adjusted", v.Sku, $"{Money.ShowQty(b.Qty)}: {reason}" + (free > 0 ? $", {free} tags free" : ""), b.StoreId);
            return new { level.OnHand, Free = free };
        }).Needs(Perm.Stock);

        // More of an item. Each piece can come with its own EPC: read or typed, or made here.
        stock.MapPost("/add", async (AddBody b, Db db, Current me, StockService s, RfidService rfid, Audit audit) =>
        {
            me.NeedStore(b.StoreId);
            var reason = Common.Text(b.Reason, "A reason", 200);
            var qty = Common.Qty(b.Qty);
            var v = await Single(db, b.VariantId);
            if (v.Product!.TrackExpiry && b.Expires is null) throw new Refuse("receive.expiry", $"{SalesService.Describe(v)} needs an expiry date.");
            var entry = Guid.CreateVersion7();
            var epcs = await rfid.Give(v, b.StoreId, b.Pieces, b.Make, qty, entry, b.Expires);
            await s.Move(b.StoreId, v.Id, qty, "adjust", null, me.UserId, reason, batchNo: Common.Text(b.BatchNo, "The batch number", 40, false), expires: b.Expires, id: entry);
            epcs.AddRange(await rfid.Settle(b.StoreId, v.Id, entry, expires: b.Expires));
            await audit.Write("stock.adjusted", v.Sku, $"{Money.ShowQty(qty)}: {reason}" + (epcs.Count > 0 ? $", {epcs.Count} EPCs" : ""), b.StoreId);
            return new { (await s.Level(b.StoreId, v.Id)).OnHand, EntryId = entry, Epcs = epcs };
        }).Needs(Perm.Stock);

        // ---------- counts ----------

        stock.MapGet("/counts", async (Guid? storeId, Db db, Current me) =>
        {
            var store = me.StoreFilter(storeId);
            return await db.StockCounts.AsNoTracking().Where(c => store == null || c.StoreId == store).OrderByDescending(c => c.StartedAt).Take(50).Select(c => new
            {
                c.Id, c.Name, c.Status, c.StoreId, c.StartedAt, c.PostedAt, Items = c.Lines.Count, Counted = c.Lines.Count(l => l.Counted != null), Different = c.Lines.Count(l => l.Counted != null && l.Counted != l.Expected),
                By = db.Users.Where(u => u.Id == c.StartedBy).Select(u => u.FullName).FirstOrDefault(),
            }).ToListAsync();
        }).Needs(Perm.Stock);

        stock.MapPost("/counts", async (CountStart b, Db db, Current me, TimeProvider clock) =>
        {
            me.NeedStore(b.StoreId);
            var c = new StockCount { StoreId = b.StoreId, Name = Common.Text(b.Name, "A name for the count", 80), StartedAt = clock.GetUtcNow().UtcDateTime, StartedBy = me.UserId };
            var items = await db.Variants.Where(v => v.Active && v.Product!.Active && v.Product.Kind == "standard" && (b.CategoryId == null || v.Product.CategoryId == b.CategoryId))
                .Select(v => new { v.Id, OnHand = db.StockLevels.Where(l => l.VariantId == v.Id && l.StoreId == b.StoreId).Select(l => l.OnHand).FirstOrDefault() }).ToListAsync();
            if (items.Count == 0) throw new Refuse("count.empty", "There is nothing to count there.");
            c.Lines = [.. items.Select(i => new StockCountLine { StockCountId = c.Id, VariantId = i.Id, Expected = i.OnHand })];
            db.StockCounts.Add(c);
            return new { c.Id };
        }).Needs(Perm.Stock);

        stock.MapGet("/counts/{id:guid}", async (Guid id, Db db, Current me) =>
        {
            var c = await db.StockCounts.AsNoTracking().FirstOrDefaultAsync(c => c.Id == id) ?? throw Refuse.NotFound("That count");
            me.NeedStore(c.StoreId);
            var lines = await (from l in db.StockCountLines where l.StockCountId == id join v in db.Variants on l.VariantId equals v.Id orderby v.Product!.Name, v.Sku
                               select new { l.VariantId, v.Product!.Name, v.Label, v.Sku, v.Barcode, v.Product.Unit, v.Product.TrackRfid, l.Expected, l.Counted, l.Epcs }).ToListAsync();
            return new { c.Id, c.Name, c.Status, c.StoreId, c.StartedAt, c.PostedAt, Lines = lines.Select(l => new { l.VariantId, l.Name, l.Label, l.Sku, l.Barcode, l.Unit, l.TrackRfid, l.Expected, l.Counted, Tags = l.Epcs == "" ? 0 : l.Epcs.Count(ch => ch == ',') + 1 }) };
        }).Needs(Perm.Stock);

        stock.MapPost("/counts/{id:guid}/lines", async (Guid id, CountLine[] lines, Db db, Current me) =>
        {
            var c = await OpenCount(db, me, id);
            foreach (var x in lines)
            {
                if (x.Counted is < 0 or > 1_000_000_000) throw new Refuse("field.quantity", "A count cannot be below zero.");
                var l = c.Lines.FirstOrDefault(l => l.VariantId == x.VariantId) ?? throw Refuse.NotFound("That item in this count");
                l.Counted = x.Counted;
                l.Epcs = "";
            }
            return Results.NoContent();
        }).Needs(Perm.Stock);

        // Tags read by a handheld or fixed reader. Reading the same tag twice never counts it twice.
        stock.MapPost("/counts/{id:guid}/tags", async (Guid id, CountRfid b, Db db, Current me, RfidService rfid) =>
        {
            var c = await OpenCount(db, me, id);
            var epcs = Epc.CleanAll(b.Epcs);
            var tags = await db.RfidTags.Where(t => epcs.Contains(t.Epc)).ToDictionaryAsync(t => t.Epc);
            int added = 0, unknown = 0, sold = 0, elsewhere = 0;
            foreach (var epc in epcs)
            {
                if (!tags.TryGetValue(epc, out var t) || t.Status == "retired") { unknown++; continue; }
                await rfid.StillHere(t);
                if (t.Status == "sold") { sold++; continue; }
                if (t.StoreId != c.StoreId) { elsewhere++; continue; }
                var l = c.Lines.FirstOrDefault(l => l.VariantId == t.VariantId);
                if (l is null) { elsewhere++; continue; }
                var have = l.Epcs.Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet();
                if (!have.Add(epc)) continue;
                l.Epcs = string.Join(',', have);
                l.Counted = have.Count * 1000L;
                added++;
            }
            return new { Added = added, Unknown = unknown, Sold = sold, Elsewhere = elsewhere };
        }).Needs(Perm.Stock);

        stock.MapPost("/counts/{id:guid}/post", async (Guid id, Db db, Current me, StockService s, RfidService rfid, Audit audit, TimeProvider clock) =>
        {
            var c = await OpenCount(db, me, id);
            var counted = c.Lines.Where(l => l.Counted != null).ToList();
            if (counted.Count == 0) throw new Refuse("count.empty", "Nothing has been counted yet.");
            var changed = 0;
            // An item that was deleted after the count began has no stock any more, whatever was counted.
            var ids = counted.Select(l => l.VariantId).ToList();
            var gone = (await db.Variants.Where(v => ids.Contains(v.Id) && !v.Active).Select(v => v.Id).ToListAsync()).ToHashSet();
            foreach (var l in counted.Where(l => !gone.Contains(l.VariantId)))
            {
                // Sales made while counting are kept: only the difference found is applied.
                var diff = l.Counted!.Value - l.Expected;
                if (diff != 0) { await s.Move(c.StoreId, l.VariantId, diff, "count", c.Id, me.UserId, c.Name); changed++; }
                if (l.Epcs == "") { if (diff != 0) await rfid.Settle(c.StoreId, l.VariantId); continue; }
                var seen = l.Epcs.Split(',').ToHashSet();
                foreach (var t in await db.RfidTags.Where(t => t.StoreId == c.StoreId && t.VariantId == l.VariantId && (t.Status == "in-stock" || t.Status == "missing")).ToListAsync())
                    if (seen.Contains(t.Epc)) { t.Status = "in-stock"; t.PickedAt = null; t.LastSeenAt = clock.GetUtcNow().UtcDateTime; }
                    else if (t.CreatedAt < c.StartedAt) t.Status = t.Made && t.LastSeenAt is null ? "retired" : "missing"; // an EPC that was never on a tag cannot be found later
                await rfid.Settle(c.StoreId, l.VariantId);
            }
            c.Status = "posted"; c.PostedAt = clock.GetUtcNow().UtcDateTime;
            await audit.Write("count.posted", c.Name, $"{counted.Count} counted, {changed} changed", c.StoreId);
            return new { Counted = counted.Count, Changed = changed };
        }).Needs(Perm.Stock);

        stock.MapPost("/counts/{id:guid}/cancel", async (Guid id, Db db, Current me) => { (await OpenCount(db, me, id)).Status = "cancelled"; return Results.NoContent(); }).Needs(Perm.Stock);

        // ---------- transfers ----------

        stock.MapGet("/transfers", async (Db db, Current me) =>
        {
            var mine = me.User!.StoreId;
            return await db.Transfers.AsNoTracking().Where(t => mine == null || t.FromStoreId == mine || t.ToStoreId == mine).OrderByDescending(t => t.SentAt).ThenBy(t => t.Id).Take(100).Select(t => new
            {
                t.Id, t.Number, t.Status, t.SentAt, t.ReceivedAt, t.FromStoreId, t.ToStoreId,
                From = db.Stores.Where(s => s.Id == t.FromStoreId).Select(s => s.Name).FirstOrDefault(), To = db.Stores.Where(s => s.Id == t.ToStoreId).Select(s => s.Name).FirstOrDefault(),
                Lines = t.Lines.Select(l => new { l.Id, l.Qty, l.ReceivedQty, Name = db.Variants.Where(v => v.Id == l.VariantId).Select(v => v.Product!.Name + (v.Label == "" ? "" : ", " + v.Label)).FirstOrDefault() }).ToList(),
            }).AsSplitQuery().ToListAsync();
        }).Needs(Perm.Stock);

        // Someone at one store still needs to see the names of the others to send stock there.
        stock.MapGet("/transfer-stores", async (Db db) => await db.Stores.AsNoTracking().Where(s => s.Active).OrderBy(s => s.Name).Select(s => new { s.Id, s.Name }).ToListAsync()).Needs(Perm.Stock);

        stock.MapPost("/transfers", async (TransferBody b, Db db, Current me, StockService s, RfidService rfid, Numbers numbers, Audit audit, TimeProvider clock) =>
        {
            me.NeedStore(b.FromStoreId);
            if (b.FromStoreId == b.ToStoreId || !await db.Stores.AnyAsync(x => x.Id == b.ToStoreId && x.Active)) throw new Refuse("transfer.store", "Choose another store to send to.");
            if (b.Lines is not { Length: > 0 and <= 500 } || b.Lines.Select(l => l.VariantId).Distinct().Count() != b.Lines.Length) throw new Refuse("transfer.empty", "Add each item once.");
            var t = new Transfer { Number = await numbers.Next<Transfer>(x => x.Number), FromStoreId = b.FromStoreId, ToStoreId = b.ToStoreId, SentAt = clock.GetUtcNow().UtcDateTime, SentBy = me.UserId };
            foreach (var l in b.Lines)
            {
                var v = await Single(db, l.VariantId);
                var level = await s.Level(b.FromStoreId, v.Id);
                if (level.OnHand < Common.Qty(l.Qty)) throw new Refuse("stock.insufficient", $"There are only {Money.ShowQty(level.OnHand)} of {SalesService.Describe(v)}.");
                var epcs = Epc.CleanAll(l.Epcs);
                if (epcs.Count * 1000L > l.Qty) throw new Refuse("transfer.tags", $"More tags than items for {SalesService.Describe(v)}.");
                var tags = await db.RfidTags.Where(x => epcs.Contains(x.Epc)).ToListAsync();
                if (tags.Count != epcs.Count || tags.Any(x => x.VariantId != v.Id || x.StoreId != b.FromStoreId || x.Status is not ("in-stock" or "missing")))
                    throw new Refuse("transfer.tags", $"One of the tags read is not {SalesService.Describe(v)} in stock at this store.");
                // The EPCs next in line travel with the pieces that were not read.
                if (RfidService.EachHasEpc(v.Product!)) tags.AddRange(await rfid.Take(b.FromStoreId, v.Id, (int)Math.Min(l.Qty / 1000 - epcs.Count, RfidService.MostAtOnce)));
                foreach (var tag in tags) { tag.Status = "in-transit"; tag.ClaimedBy = null; tag.ClaimExpires = null; }
                var batches = await s.NextBatches(b.FromStoreId, v.Id, l.Qty);
                var cost = await s.Move(b.FromStoreId, v.Id, -l.Qty, "transfer-out", t.Id, me.UserId, $"Transfer {t.Number}");
                t.Lines.Add(new TransferLine
                {
                    TransferId = t.Id, VariantId = v.Id, Qty = l.Qty, UnitCost = cost, Epcs = string.Join(',', tags.Select(x => x.Epc)),
                    Batches = string.Join('\n', batches.Select(x => $"{x.No.Replace('|', ' ')}|{x.Expires:yyyy-MM-dd}|{x.Qty}")),
                });
            }
            db.Transfers.Add(t);
            await audit.Write("transfer.sent", t.Number.ToString(), $"{b.Lines.Length} items", b.FromStoreId);
            return new { t.Id, t.Number };
        }).Needs(Perm.Stock);

        stock.MapPost("/transfers/{id:guid}/receive", async (Guid id, Dictionary<Guid, long> received, Db db, Current me, StockService s, RfidService rfid, Audit audit, TimeProvider clock) =>
        {
            var t = await db.Transfers.Include(t => t.Lines).FirstOrDefaultAsync(t => t.Id == id) ?? throw Refuse.NotFound("That transfer");
            me.NeedStore(t.ToStoreId);
            if (t.Status != "sent") throw new Refuse("transfer.done", "That transfer was already received.", 409);
            var lost = new List<string>();
            foreach (var l in t.Lines)
            {
                var qty = received.GetValueOrDefault(l.Id, l.Qty);
                if (qty < 0 || qty > l.Qty) throw new Refuse("transfer.quantity", "You cannot receive more than was sent.");
                l.ReceivedQty = qty;
                var left = qty;
                foreach (var p in l.Batches.Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(x => x.Split('|')))
                {
                    var take = Math.Min(left, long.Parse(p[2]));
                    await s.Move(t.ToStoreId, l.VariantId, take, "transfer-in", t.Id, me.UserId, $"Transfer {t.Number}", l.UnitCost, batchNo: p[0], expires: DateOnly.ParseExact(p[1], "yyyy-MM-dd"));
                    left -= take;
                }
                await s.Move(t.ToStoreId, l.VariantId, left, "transfer-in", t.Id, me.UserId, $"Transfer {t.Number}", l.UnitCost);
                // When some did not arrive, nobody knows which tags those were. They stay "missing" until read at this store.
                var epcs = l.Epcs.Split(',', StringSplitOptions.RemoveEmptyEntries);
                foreach (var tag in await db.RfidTags.Where(x => epcs.Contains(x.Epc) && x.Status == "in-transit").ToListAsync())
                { tag.StoreId = t.ToStoreId; tag.Status = qty == l.Qty ? "in-stock" : tag.Made && tag.LastSeenAt is null ? "retired" : "missing"; }
                await rfid.Settle(t.ToStoreId, l.VariantId);
                if (qty < l.Qty) lost.Add($"{Money.ShowQty(l.Qty - qty)} short");
            }
            t.Status = "received"; t.ReceivedAt = clock.GetUtcNow().UtcDateTime;
            await audit.Write("transfer.received", t.Number.ToString(), lost.Count == 0 ? "Complete" : string.Join(", ", lost), t.ToStoreId);
            return Results.NoContent();
        }).Needs(Perm.Stock);

        MapPurchasing(api);
    }

    private static void MapPurchasing(RouteGroupBuilder api)
    {
        api.MapGet("/suppliers", async (Db db) => await db.Suppliers.AsNoTracking().OrderBy(s => s.Name).Select(s => new
        { s.Id, s.Code, s.Name, s.Contact, s.Phone, s.Mobile, s.Email, s.City, s.ClientType, s.AccountNo, s.LastPurchase, s.Flagged, s.Active, Items = db.ItemSuppliers.Count(i => i.SupplierId == s.Id), Owed = db.SupplierEntries.Where(e => e.SupplierId == s.Id).Sum(e => e.Amount) }).ToListAsync()).Needs(Perm.Purchasing, Perm.Money, Perm.Products);

        api.MapGet("/suppliers/{id:guid}/entries", async (Guid id, Db db, Current me) => await db.SupplierEntries.AsNoTracking().Where(e => e.SupplierId == id && (me.User!.StoreId == null || e.StoreId == me.User.StoreId))
            .OrderByDescending(e => e.Date).ThenByDescending(e => e.At).Take(100).Select(e => new { e.Id, e.Kind, e.Reference, e.Amount, e.Date, e.Due }).ToListAsync()).Needs(Perm.Purchasing, Perm.Money);

        api.MapGet("/suppliers/{id:guid}", async (Guid id, Db db) =>
        {
            var s = await db.Suppliers.AsNoTracking().FirstOrDefaultAsync(s => s.Id == id) ?? throw Refuse.NotFound("That supplier");
            return new
            {
                s.Id, s.Code, s.Name, s.FirstName, s.LastName, s.Title, s.Company, s.Address1, s.Address2, s.City, s.State, s.Zip, s.Country, s.Phone, s.Ext, s.Fax, s.Mobile, s.Email, s.Website, s.ClientType,
                s.Birthday, s.LastPurchase, s.LastMailing, s.Flagged, s.AccountNo, s.DiscountBp, s.CreditLimit, s.Notes, s.Active,
                Picture = Photo.Address(await db.Photos.Where(p => p.OwnerId == id).Select(p => p.Data).FirstOrDefaultAsync()),
            };
        }).Needs(Perm.Purchasing, Perm.Money);

        api.MapGet("/suppliers/types", async (Db db) => await db.Suppliers.Where(s => s.ClientType != "").Select(s => s.ClientType).Distinct().OrderBy(x => x).ToListAsync()).Needs(Perm.Purchasing);
        api.MapPost("/suppliers", async (ClientBody b, ClientService clients) => new { (await clients.AddSupplier(b)).Id }).Needs(Perm.Purchasing);
        api.MapPut("/suppliers/{id:guid}", async (Guid id, ClientBody b, ClientService clients) => { await clients.ChangeSupplier(id, b); return Results.NoContent(); }).Needs(Perm.Purchasing);

        api.MapPost("/suppliers/{id:guid}/pay", async (Guid id, PaySupplier b, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            me.NeedStore(b.StoreId);
            var s = await db.Suppliers.FindAsync(id) ?? throw Refuse.NotFound("That supplier");
            var account = await MoneyEndpoints.Account(db, me, b.AccountId);
            Common.Amount(b.Amount, "The payment", allowZero: false);
            var owed = await db.SupplierEntries.Where(e => e.SupplierId == id).SumAsync(e => e.Amount);
            if (b.Amount > owed) throw new Refuse("supplier.overpaid", $"You owe {s.Name} {Money.Show(owed)}, so this payment is too much.");
            var entry = new SupplierEntry { SupplierId = id, StoreId = b.StoreId, Kind = "payment", Reference = Common.Text(b.Reference, "The reference", 60, false), Amount = -b.Amount, Date = b.Date, At = clock.GetUtcNow().UtcDateTime, UserId = me.UserId };
            db.SupplierEntries.Add(entry);
            db.MoneyEntries.Add(new MoneyEntry { AccountId = account.Id, StoreId = b.StoreId, Kind = "supplier", Category = "Supplier payment", Note = $"{s.Name} {entry.Reference}".Trim(), Amount = -b.Amount, Date = b.Date, RefId = entry.Id, At = entry.At, UserId = me.UserId });
            await audit.Write("supplier.paid", s.Name, $"{Money.Show(b.Amount)} from {account.Name}", b.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Money);

        var po = api.MapGroup("/orders");

        po.MapGet("", async (Guid? storeId, string? status, Db db, Current me) =>
        {
            var store = me.StoreFilter(storeId);
            return await db.PurchaseOrders.AsNoTracking().Where(o => (store == null || o.StoreId == store) && (status == null || status == "" || (status == "open" ? o.Status == "draft" || o.Status == "ordered" || o.Status == "part-received" : o.Status == status)))
                .OrderByDescending(o => o.Number).Take(100).Select(o => new
                {
                    o.Id, o.Number, o.Status, o.CreatedAt, o.Expected, Store = db.Stores.Where(s => s.Id == o.StoreId).Select(s => s.Name).FirstOrDefault(), Supplier = db.Suppliers.Where(s => s.Id == o.SupplierId).Select(s => s.Name).FirstOrDefault(),
                    Items = o.Lines.Count, Value = o.Lines.Sum(l => l.Qty * l.UnitCost / 1000),
                }).ToListAsync();
        }).Needs(Perm.Purchasing);

        po.MapGet("/{id:guid}", async (Guid id, Db db, Current me, SettingsStore settings, TimeProvider clock) =>
        {
            var o = await db.PurchaseOrders.AsNoTracking().FirstOrDefaultAsync(o => o.Id == id) ?? throw Refuse.NotFound("That order");
            me.NeedStore(o.StoreId);
            var threeWeeks = clock.GetUtcNow().UtcDateTime.AddDays(-21);
            var (january, lastJanuary) = (new DateTime(clock.GetUtcNow().Year, 1, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(clock.GetUtcNow().Year - 1, 1, 1, 0, 0, 0, DateTimeKind.Utc));
            return new
            {
                o.Id, o.Number, o.Status, o.StoreId, o.SupplierId, o.CreatedAt, o.Expected, Header = await settings.Get("order.header"), Business = await settings.Get("business.name"),
                Supplier = await db.Suppliers.Where(s => s.Id == o.SupplierId).Select(s => new { s.Name, s.Contact, s.Address1, s.Address2, s.City, s.State, s.Zip, s.Country, s.Phone, s.Fax, s.AccountNo }).FirstOrDefaultAsync(),
                Store = await db.Stores.Where(s => s.Id == o.StoreId).Select(s => new { s.Name, s.Address, s.Address2, s.City, s.State, s.Zip, s.Country, s.Phone, s.Fax }).FirstAsync(),
                Lines = await (from l in db.PurchaseOrderLines where l.PurchaseOrderId == id join v in db.Variants on l.VariantId equals v.Id orderby v.Product!.Name, v.Sku
                               select new { l.Id, l.VariantId, v.Sku, v.Product!.Name, v.Label, v.Product.Unit, v.Product.TrackExpiry, v.Product.TrackRfid, v.Product.Serialized, v.Product.SoldByWeight, l.Qty, l.Received, l.UnitCost,
                                   // The rest of the old order sheet: what there is, what is coming and what customers wait for.
                                   v.CaseQty, v.BaseStock, v.ReorderPoint, v.ReorderQty, Department = db.Categories.Where(c => c.Id == v.Product.CategoryId).Select(c => c.Name).FirstOrDefault(),
                                   SupplierCode = db.ItemSuppliers.Where(i => i.ProductId == v.ProductId && i.SupplierId == o.SupplierId).Select(i => i.Code).FirstOrDefault(),
                                   OnHand = db.StockLevels.Where(x => x.VariantId == v.Id && x.StoreId == o.StoreId).Select(x => x.OnHand).FirstOrDefault(),
                                   OnOrder = db.PurchaseOrders.Where(x => x.StoreId == o.StoreId && (x.Status == "ordered" || x.Status == "part-received")).SelectMany(x => x.Lines).Where(x => x.VariantId == v.Id).Sum(x => x.Qty - x.Received),
                                   CustomerOrders = db.CustomerOrders.Where(x => x.VariantId == v.Id && x.StoreId == o.StoreId && x.Status == "open").Sum(x => x.Qty),
                                   // AVSALE, for a week, and LASTYR.
                                   Sold3Weeks = -db.StockMoves.Where(x => x.VariantId == v.Id && x.StoreId == o.StoreId && (x.Kind == "sale" || x.Kind == "return" || x.Kind == "void") && x.At >= threeWeeks).Sum(x => x.Qty),
                                   LastYear = -db.StockMoves.Where(x => x.VariantId == v.Id && x.StoreId == o.StoreId && (x.Kind == "sale" || x.Kind == "return" || x.Kind == "void") && x.At >= lastJanuary && x.At < january).Sum(x => x.Qty),
                                   LastShipment = db.StockMoves.Where(x => x.VariantId == v.Id && x.StoreId == o.StoreId && x.Kind == "received").Max(x => (DateTime?)x.At) }).ToListAsync(),
            };
        }).Needs(Perm.Purchasing);

        // What to buy, less what is already on order. The ways of Retail Plus: "reorder" for everything at or below its reorder point,
        // "week" and "weeks" for one or two weeks of stock, "month" by last year's sales, and "blank" for every item of a supplier with nothing filled in.
        po.MapGet("/suggested", async (Guid storeId, string? method, Guid? supplierId, Guid? categoryId, bool? flagged, Db db, Current me, TimeProvider clock) =>
        {
            me.NeedStore(storeId);
            method ??= "reorder";
            if (method != "reorder") return (object)await ByFormula(db, storeId, method, supplierId, categoryId, flagged == true, clock);
            var rows = await (from v in db.Variants.AsNoTracking()
                              where v.Active && v.Product!.Active && v.Product.Kind == "standard" && v.ReorderPoint > 0
                                  && (supplierId == null || v.Product.SupplierId == supplierId) && (categoryId == null || v.Product.CategoryId == categoryId) && (flagged != true || v.Flagged)
                              let onHand = db.StockLevels.Where(l => l.VariantId == v.Id && l.StoreId == storeId).Select(l => l.OnHand).FirstOrDefault()
                              let coming = db.PurchaseOrders.Where(o => o.StoreId == storeId && (o.Status == "draft" || o.Status == "ordered" || o.Status == "part-received")).SelectMany(o => o.Lines).Where(l => l.VariantId == v.Id).Sum(l => l.Qty - l.Received)
                              let waiting = db.CustomerOrders.Where(o => o.VariantId == v.Id && o.StoreId == storeId && o.Status == "open").Sum(o => o.Qty)
                              where onHand + coming - waiting <= v.ReorderPoint
                              orderby v.Product!.Name
                              select new { v.Id, v.Sku, v.Product!.Name, v.Label, v.Product.SupplierId, v.ReorderPoint, v.ReorderQty, v.BaseStock, OnHand = onHand - waiting, Coming = coming, v.Cost }).ToListAsync();
            // As in Retail Plus: the reorder quantity or, when there is none, enough to bring it back up to the base stock.
            return (object)rows.Select(r => new { r.Id, r.Sku, r.Name, r.Label, r.SupplierId, r.OnHand, r.Coming, r.ReorderPoint, r.Cost, Suggest = Math.Max(r.ReorderQty > 0 ? r.ReorderQty : r.BaseStock - r.OnHand - r.Coming, r.ReorderPoint - r.OnHand - r.Coming) }).Where(r => r.Suggest > 0);
        }).Needs(Perm.Purchasing);

        po.MapPost("", async (PoBody b, Db db, Current me, Numbers numbers, Audit audit, TimeProvider clock) =>
        {
            me.NeedStore(b.StoreId);
            var o = new PurchaseOrder { Number = await numbers.Next<PurchaseOrder>(x => x.Number), StoreId = b.StoreId, CreatedAt = clock.GetUtcNow().UtcDateTime, CreatedBy = me.UserId };
            await Fill(o, b, db);
            db.PurchaseOrders.Add(o);
            await audit.Write("order.added", o.Number.ToString(), $"{o.Lines.Count} items", o.StoreId);
            return new { o.Id, o.Number };
        }).Needs(Perm.Purchasing);

        po.MapPut("/{id:guid}", async (Guid id, PoBody b, Db db, Current me) =>
        {
            var o = await db.PurchaseOrders.Include(o => o.Lines).FirstOrDefaultAsync(o => o.Id == id) ?? throw Refuse.NotFound("That order");
            me.NeedStore(o.StoreId); me.NeedStore(b.StoreId);
            if (o.Status != "draft") throw new Refuse("order.sent", "Only a draft can be changed.");
            db.PurchaseOrderLines.RemoveRange(o.Lines);
            o.Lines.Clear();
            o.StoreId = b.StoreId;
            await Fill(o, b, db);
            return Results.NoContent();
        }).Needs(Perm.Purchasing);

        po.MapPost("/{id:guid}/{action:regex(^(order|cancel)$)}", async (Guid id, string action, Db db, Current me, Audit audit) =>
        {
            var o = await db.PurchaseOrders.FirstOrDefaultAsync(o => o.Id == id) ?? throw Refuse.NotFound("That order");
            me.NeedStore(o.StoreId);
            if (action == "order" ? o.Status != "draft" : o.Status is not ("draft" or "ordered" or "part-received")) throw new Refuse("order.status", "That cannot be done to this order any more.", 409);
            // Cancelling an order that has partly arrived only stops the rest.
            o.Status = action == "order" ? "ordered" : o.Status == "part-received" ? "received" : "cancelled";
            await audit.Write($"order.{action}", o.Number.ToString(), "", o.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Purchasing);

        po.MapPost("/{id:guid}/receive", async (Guid id, ReceiveBody b, Db db, Current me, StockService s, RfidService rfid, Audit audit, TimeProvider clock) =>
        {
            var o = await db.PurchaseOrders.Include(o => o.Lines).FirstOrDefaultAsync(o => o.Id == id) ?? throw Refuse.NotFound("That order");
            me.NeedStore(o.StoreId);
            if (o.Status is not ("ordered" or "part-received")) throw new Refuse("order.status", "Mark the order as ordered before receiving it.", 409);
            var invoice = Common.Text(b.Invoice, "The supplier's invoice number", 60);
            if (await db.SupplierEntries.AnyAsync(e => e.SupplierId == o.SupplierId && e.Kind == "bill" && e.Reference == invoice)) throw new Refuse("invoice.duplicate", $"Invoice {invoice} from this supplier was already entered.", 409);
            var lines = (b.Lines ?? []).Where(l => l.Qty != 0).ToList();
            if (lines.Count == 0 || lines.Select(l => l.LineId).Distinct().Count() != lines.Count) throw new Refuse("receive.empty", "Enter how many arrived.");
            var now = clock.GetUtcNow().UtcDateTime;
            long value = 0;
            var given = 0;
            Common.Amount(b.Extra, "The shipping cost");
            var goods = lines.Sum(x => StockService.Value(x.Qty, o.Lines.FirstOrDefault(l => l.Id == x.LineId)?.UnitCost ?? 0));
            // Each item takes its share of the shipping by what it costs. With nothing but free items, it is shared by number.
            long Landed(ReceiveLine x, PurchaseOrderLine l) => b.Extra == 0 || x.Qty <= 0 ? l.UnitCost : l.UnitCost + (goods > 0
                ? Domain.Pricing.DivRound((Int128)b.Extra * l.UnitCost, goods) : Domain.Pricing.DivRound((Int128)b.Extra * 1000, lines.Sum(y => y.Qty)));
            if (b.UnflagOthers) await db.Variants.Where(v => v.Flagged).ExecuteUpdateAsync(x => x.SetProperty(v => v.Flagged, false));
            foreach (var x in lines)
            {
                var l = o.Lines.FirstOrDefault(l => l.Id == x.LineId) ?? throw Refuse.NotFound("That line");
                var v = await Single(db, l.VariantId);
                if (Common.Qty(x.Qty) > l.Qty - l.Received) throw new Refuse("receive.toomany", $"Only {Money.ShowQty(l.Qty - l.Received)} of {SalesService.Describe(v)} are still due.");
                if (v.Product!.TrackExpiry && x.Expires is null) throw new Refuse("receive.expiry", $"{SalesService.Describe(v)} needs an expiry date.");
                var entry = Guid.CreateVersion7();
                given += (await rfid.Give(v, o.StoreId, [.. x.Pieces ?? [], .. (x.Epcs ?? []).Select(e => new PieceIn(e))], x.Make, x.Qty, entry, x.Expires)).Count;
                l.Received += x.Qty;
                await s.Move(o.StoreId, v.Id, x.Qty, "received", o.Id, me.UserId, $"Order {o.Number}", Landed(x, l), batchNo: Common.Text(x.BatchNo, "The batch number", 40, false), expires: x.Expires, id: entry);
                given += (await rfid.Settle(o.StoreId, v.Id, entry, expires: x.Expires)).Count;
                v.Cost = l.UnitCost; // the latest buying price
                if (b.Flag) v.Flagged = true;
                if (await db.ItemSuppliers.FirstOrDefaultAsync(i => i.ProductId == v.ProductId && i.SupplierId == o.SupplierId) is { } from) from.Cost = l.UnitCost;
                value += StockService.Value(x.Qty, l.UnitCost);
            }
            o.Status = o.Lines.All(l => l.Received >= l.Qty) ? "received" : "part-received";
            var store = await db.Stores.FirstAsync(x => x.Id == o.StoreId);
            var today = store.DateAt(now);
            (await db.Suppliers.FindAsync(o.SupplierId))!.LastPurchase = today;
            db.SupplierEntries.Add(new SupplierEntry { SupplierId = o.SupplierId, StoreId = o.StoreId, Kind = "bill", Reference = invoice, Amount = value, Date = today, Due = b.Due ?? today.AddDays(30), RefId = o.Id, At = now, UserId = me.UserId });
            await audit.Write("order.received", o.Number.ToString(), $"Invoice {invoice}, {Money.Show(value)}" + (b.Extra > 0 ? $", {Money.Show(b.Extra)} shipping added to the cost" : "") + (given > 0 ? $", {given} EPCs" : ""), o.StoreId);
            return new { o.Status, Value = value, Epcs = given };
        }).Needs(Perm.Purchasing);
    }

    private static async Task<object> ByFormula(Db db, Guid storeId, string method, Guid? supplierId, Guid? categoryId, bool flagged, TimeProvider clock)
    {
        if (method is not ("week" or "weeks" or "month" or "blank")) throw new Refuse("order.method", "Choose how to work out the order.");
        if (method == "blank" && supplierId is null && categoryId is null && !flagged) throw new Refuse("order.method", "Choose a supplier or a department for a blank order.");
        var now = clock.GetUtcNow().UtcDateTime;
        // Average sales of the past three weeks, or the same month of last year.
        var (start, end) = method == "month" ? (new DateTime(now.Year - 1, now.Month, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(now.Year - 1, now.Month, 1, 0, 0, 0, DateTimeKind.Utc).AddMonths(1)) : (now.AddDays(-21), now.AddDays(1));
        var rows = await (from v in db.Variants.AsNoTracking()
                          where v.Active && v.Product!.Active && v.Product.Kind == "standard" && (supplierId == null || v.Product.SupplierId == supplierId) && (categoryId == null || v.Product.CategoryId == categoryId) && (!flagged || v.Flagged)
                          let onHand = db.StockLevels.Where(l => l.VariantId == v.Id && l.StoreId == storeId).Select(l => l.OnHand).FirstOrDefault()
                          let coming = db.PurchaseOrders.Where(o => o.StoreId == storeId && (o.Status == "draft" || o.Status == "ordered" || o.Status == "part-received")).SelectMany(o => o.Lines).Where(l => l.VariantId == v.Id).Sum(l => l.Qty - l.Received)
                          let waiting = db.CustomerOrders.Where(o => o.VariantId == v.Id && o.StoreId == storeId && o.Status == "open").Sum(o => o.Qty)
                          let sold = -db.StockMoves.Where(m => m.StoreId == storeId && m.VariantId == v.Id && (m.Kind == "sale" || m.Kind == "return" || m.Kind == "void") && m.At >= start && m.At < end).Sum(m => m.Qty)
                          orderby v.Product!.Name, v.Sku
                          select new { v.Id, v.Sku, v.Product!.Name, v.Label, v.Product!.SupplierId, v.ReorderPoint, v.BaseStock, OnHand = onHand - waiting, Coming = coming, Sold = sold, v.Cost, Whole = !v.Product!.SoldByWeight }).Take(500).ToListAsync();
        long Needed(long sold, long baseStock, long onHand, long coming, bool whole)
        {
            var want = method switch { "week" => Domain.Pricing.DivRound(sold, 3), "weeks" => Domain.Pricing.DivRound((Int128)sold * 2, 3), "month" => sold + baseStock, _ => 0 };
            var qty = Math.Max(0, want - onHand - coming);
            return method == "blank" ? 0 : whole ? (qty + 999) / 1000 * 1000 : qty;
        }
        return rows.Select(r => new { r.Id, r.Sku, r.Name, r.Label, r.SupplierId, r.OnHand, r.Coming, r.ReorderPoint, r.Cost, Suggest = Needed(r.Sold, r.BaseStock, r.OnHand, r.Coming, r.Whole) }).Where(r => r.Suggest > 0 || method == "blank");
    }

    private static async Task Fill(PurchaseOrder o, PoBody b, Db db)
    {
        if (!await db.Suppliers.AnyAsync(s => s.Id == b.SupplierId && s.Active)) throw new Refuse("order.supplier", "Choose a supplier.");
        if (b.Lines is not { Length: > 0 and <= 500 } || b.Lines.Select(l => l.VariantId).Distinct().Count() != b.Lines.Length) throw new Refuse("order.empty", "Add each item once.");
        o.SupplierId = b.SupplierId; o.Expected = b.Expected;
        foreach (var l in b.Lines)
        {
            await Single(db, l.VariantId);
            var line = new PurchaseOrderLine { PurchaseOrderId = o.Id, VariantId = l.VariantId, Qty = Common.Qty(l.Qty), UnitCost = Common.Amount(l.UnitCost, "The cost") };
            db.PurchaseOrderLines.Add(line);
        }
    }

    private static async Task<StockCount> OpenCount(Db db, Current me, Guid id)
    {
        var c = await db.StockCounts.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id) ?? throw Refuse.NotFound("That count");
        me.NeedStore(c.StoreId);
        return c.Status == "open" ? c : throw new Refuse("count.closed", "That count is finished.", 409);
    }

    private static async Task<Variant> Single(Db db, Guid id)
    {
        var v = await db.Variants.Include(v => v.Product).FirstOrDefaultAsync(v => v.Id == id) ?? throw Refuse.NotFound("That product");
        return v.Product!.Kind switch
        {
            "bundle" => throw new Refuse("stock.bundle", "A bundle has no stock of its own. Choose the items inside it."),
            "service" => throw new Refuse("stock.service", "A service has no stock to count."),
            _ => v,
        };
    }
}
