using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

/// <param name="Key">The same for the same matter, so a page knows which ones a person has seen already.</param>
/// <param name="Kind">door, out, critical, low, expired, front, soon or high.</param>
public record Notice(string Key, string Kind, Guid StoreId, string Store, string Name, string Sku, string Text, DateTime? At = null);

public static class NoticeEndpoints
{
    private static readonly string[] Order = ["door", "out", "critical", "low", "expired", "front", "soon", "high"];
    /// <summary>Newer pieces sold before older ones are told for a week. By then the shelf was put right, or it happened again.</summary>
    private const int FifoDays = 7;

    public static void Map(RouteGroupBuilder api)
    {
        // What someone should know now: unpaid goods at the door, stock that is low or too high, dates, and older stock left behind. Everyone gets what their role may see.
        api.MapGet("/notices", async (Guid? storeId, Db db, Current me, SettingsStore settings, TimeProvider clock) =>
        {
            var store = me.StoreFilter(storeId);
            var now = clock.GetUtcNow().UtcDateTime;
            var rows = new List<Notice>();
            var stores = await db.Stores.AsNoTracking().ToDictionaryAsync(s => s.Id);
            if (me.Can(Perm.Rfid) || me.Can(Perm.Stock))
                rows.AddRange((await (from a in db.RfidAlerts.AsNoTracking() where a.ClearedAt == null && (store == null || a.StoreId == store) orderby a.At descending
                                      select new { a.Id, a.StoreId, a.At, a.Epc, a.Antenna, Reader = db.RfidReaders.Where(r => r.Id == a.ReaderId).Select(r => r.Name).FirstOrDefault(),
                                          Item = db.Variants.Where(v => v.Id == a.VariantId).Select(v => new { v.Product!.Name, v.Label, v.Sku }).FirstOrDefault() }).Take(100).ToListAsync())
                    .Select(a => new Notice("door:" + a.Id, "door", a.StoreId, stores[a.StoreId].Name, Full(a.Item?.Name ?? "Unknown item", a.Item?.Label ?? ""), a.Item?.Sku ?? "", $"Not paid, seen at {a.Reader ?? "the door"}{(a.Antenna > 0 ? $", antenna {a.Antenna}" : "")}", a.At)));
            if (me.Can(Perm.Stock) || me.Can(Perm.Purchasing) || me.Can(Perm.Reports))
            {
                var limits = await settings.Limits();
                long low = limits.Low, high = limits.High;
                foreach (var x in await LevelRow.All(db, store).Where(x => x.Known && (x.OnHand <= 0 || x.OnHand < low || (x.ReorderPoint > 0 && x.OnHand <= x.ReorderPoint) || (high > 0 && x.OnHand > high))).OrderBy(x => x.OnHand).Take(1000).ToListAsync())
                {
                    var kind = limits.Mark(x.OnHand, x.ReorderPoint);
                    var left = Money.ShowQty(x.OnHand) + (x.Unit == "pc" ? "" : " " + x.Unit);
                    rows.Add(new($"{kind}:{x.StoreId}:{x.VariantId}", kind, x.StoreId, x.Store, Full(x.Name, x.Label), x.Sku, kind switch { "out" => "None left", "high" => $"{left} in stock, more than {Money.ShowQty(high)}", _ => $"Only {left} left" }));
                }
                var soon = DateOnly.FromDateTime(now).AddDays(Fifo.SoonDays);
                foreach (var x in await (from b in db.Batches.AsNoTracking() join v in db.Variants on b.VariantId equals v.Id where b.Remaining > 0 && b.Expires <= soon && (store == null || b.StoreId == store)
                                         group b by new { b.StoreId, b.VariantId, b.Expires, v.Product!.Name, v.Label, v.Sku, v.Product.Unit } into g orderby g.Key.Expires select new { g.Key, Left = g.Sum(b => b.Remaining) }).Take(500).ToListAsync())
                {
                    var past = x.Key.Expires < stores[x.Key.StoreId].DateAt(now);
                    var kind = past ? "expired" : "soon";
                    rows.Add(new($"{kind}:{x.Key.StoreId}:{x.Key.VariantId}:{x.Key.Expires:yyyyMMdd}", kind, x.Key.StoreId, stores[x.Key.StoreId].Name, Full(x.Key.Name, x.Key.Label), x.Key.Sku,
                        FormattableString.Invariant($"{Money.ShowQty(x.Left)}{(x.Key.Unit == "pc" ? "" : " " + x.Key.Unit)} left, {(past ? "expired" : "expires")} on {x.Key.Expires:d MMM yyyy}")));
                }
                var today = DateOnly.FromDateTime(now).AddDays(1);
                var passed = (await Fifo.Lots(db, store, today.AddDays(-FifoDays - 1), today, now)).Where(l => l.Do == "front").ToList();
                var ids = passed.Select(l => l.VariantId).ToList();
                var names = await db.Variants.AsNoTracking().Include(v => v.Product).Where(v => ids.Contains(v.Id)).ToDictionaryAsync(v => v.Id);
                foreach (var l in passed)
                    rows.Add(new($"front:{l.StoreId}:{l.VariantId}:{l.CameIn:yyyyMMdd}:{l.Expires:yyyyMMdd}:{stores[l.StoreId].DateAt(now):yyyyMMdd}", "front", l.StoreId, stores[l.StoreId].Name, Full(names[l.VariantId].Product!.Name, names[l.VariantId].Label), names[l.VariantId].Sku,
                        FormattableString.Invariant($"{Money.ShowQty(l.Left)} older left{(l.CameIn is { } day ? $" from {day:d MMM}" : "")}, but {Money.ShowQty(l.Passed)} newer sold first. Bring the older ones to the front.")));
            }
            return new
            {
                Total = rows.Count, Kinds = rows.GroupBy(r => r.Kind).ToDictionary(g => g.Key, g => g.Count()),
                Rows = rows.OrderBy(r => Array.IndexOf(Order, r.Kind)).Take(1000),
            };
        }).Needs();

        // Old and new stock of each item side by side.
        api.MapGet("/stock/fifo", async (DateOnly from, DateOnly to, Guid? storeId, Db db, Current me, TimeProvider clock) =>
        {
            if (to < from || to.DayNumber - from.DayNumber > 800) throw new Refuse("report.dates", "Choose up to two years.");
            var lots = await Fifo.Lots(db, me.StoreFilter(storeId), from, to, clock.GetUtcNow().UtcDateTime);
            var ids = lots.Select(l => l.VariantId).Distinct().ToList();
            var items = await db.Variants.AsNoTracking().Include(v => v.Product).Where(v => ids.Contains(v.Id)).ToDictionaryAsync(v => v.Id);
            var stores = await db.Stores.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Name);
            return lots.Select(l => new { l.StoreId, Store = stores[l.StoreId], l.VariantId, items[l.VariantId].Product!.Name, items[l.VariantId].Label, items[l.VariantId].Sku, Place = items[l.VariantId].Bin, items[l.VariantId].Product!.Unit, l.CameIn, l.Expires, l.Sold, l.Left, l.Do, Text = Fifo.Say(l) });
        }).Needs(Perm.Stock, Perm.Purchasing, Perm.Reports);

        // One item, piece by piece: what went, the first one first, and what is still here, the ones that go in front first.
        api.MapGet("/stock/fifo/order", async (DateOnly from, DateOnly to, Guid storeId, Guid variantId, Db db, Current me, TimeProvider clock) =>
        {
            me.NeedStore(storeId);
            if (to < from || to.DayNumber - from.DayNumber > 800) throw new Refuse("report.dates", "Choose up to two years.");
            var store = await db.Stores.AsNoTracking().FirstAsync(s => s.Id == storeId);
            var lots = await Fifo.Lots(db, storeId, from, to, clock.GetUtcNow().UtcDateTime, variantId);
            var at = lots.Select((l, i) => (Key: (l.CameIn, l.Expires), I: i)).ToDictionary(x => x.Key, x => x.I);
            int Lot(DateTime came, DateOnly? expires) => at.GetValueOrDefault((store.DateAt(came), expires), int.MaxValue);
            var front = lots.FindIndex(l => l.Left > 0 && l.Do != "expired");
            var here = await db.RfidTags.AsNoTracking().Where(t => t.StoreId == storeId && t.VariantId == variantId && t.Status == "in-stock")
                .Select(t => new { t.Epc, t.Serial, t.Flag, t.CreatedAt, t.Expires, t.LastSeenAt, Made = t.Made && t.LastSeenAt == null, Reader = db.RfidReaders.Where(r => r.Id == t.LastReaderId).Select(r => r.Name).FirstOrDefault() }).ToListAsync();
            var gone = await (from t in db.RfidTags.AsNoTracking() join s in db.Sales on t.SaleId equals s.Id
                              where t.VariantId == variantId && t.Status == "sold" && !s.Voided && s.StoreId == storeId && s.BusinessDate >= @from && s.BusinessDate <= to
                              select new { t.Epc, t.Serial, t.CreatedAt, t.Expires, t.Guessed, s.SoldAt, s.ReceiptNo }).ToListAsync();
            return new
            {
                Left = here.Count, Sold = gone.Count,
                Here = here.Select(t => (T: t, I: Lot(t.CreatedAt, t.Expires))).OrderBy(x => x.I).ThenBy(x => x.T.Epc, StringComparer.Ordinal).Take(2000)
                    .Select(x => new { x.T.Epc, x.T.Serial, x.T.Flag, CameIn = store.DateAt(x.T.CreatedAt), x.T.Expires, x.T.LastSeenAt, x.T.Made, x.T.Reader, Place = x.I < lots.Count && lots[x.I].Do == "expired" ? "expired" : x.I == front ? "front" : "behind" }),
                // Older is how many older pieces lay there when this one went, and still do.
                Gone = gone.OrderBy(t => t.SoldAt).ThenBy(t => Lot(t.CreatedAt, t.Expires)).ThenBy(t => t.Epc, StringComparer.Ordinal).Take(2000)
                    .Select(t => new { t.Epc, t.Serial, t.SoldAt, Receipt = t.ReceiptNo, CameIn = store.DateAt(t.CreatedAt), t.Expires, t.Guessed, Older = t.Guessed ? 0 : lots.Take(Math.Min(lots.Count, Lot(t.CreatedAt, t.Expires))).Where(l => l.Left > 0 && l.Since < t.SoldAt).Sum(l => l.Left) }),
            };
        }).Needs(Perm.Stock, Perm.Purchasing, Perm.Reports);

        // Asked before new stock goes on the shelf: how many are there already, and which of those stay in front of it.
        api.MapGet("/stock/fifo/older", async (Guid storeId, Guid variantId, DateOnly? expires, Db db, Current me) =>
        {
            me.NeedStore(storeId);
            var there = Math.Max(0, await db.StockLevels.Where(l => l.StoreId == storeId && l.VariantId == variantId).Select(l => l.OnHand).FirstOrDefaultAsync());
            var batches = await db.Batches.AsNoTracking().Where(b => b.StoreId == storeId && b.VariantId == variantId && b.Remaining > 0).Select(b => new { b.Expires, b.Remaining }).ToListAsync();
            // The same order as in the report: by expiry date when every piece has one, otherwise by the day it came in.
            var later = expires is { } e && batches.Sum(b => b.Remaining) >= there ? Math.Min(there, batches.Where(b => b.Expires > e).Sum(b => b.Remaining)) : 0;
            var since = there == 0 ? null : await db.RfidTags.Where(t => t.StoreId == storeId && t.VariantId == variantId && t.Status == "in-stock").MinAsync(t => (DateTime?)t.CreatedAt);
            var store = await db.Stores.AsNoTracking().FirstAsync(s => s.Id == storeId);
            return new { Older = there - later, Later = later, Since = since is { } day ? store.DateAt(day) : (DateOnly?)null };
        }).Needs(Perm.Stock, Perm.Purchasing, Perm.Rfid);
    }

    private static string Full(string name, string label) => label == "" ? name : $"{name}, {label}";
}
