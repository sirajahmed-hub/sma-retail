using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;

namespace SmaRetail.Services;

/// <summary>Pieces of one item that came in on the same day with the same expiry date. Quantities are in thousandths.</summary>
public sealed class Lot
{
    public Guid StoreId { get; init; }
    public Guid VariantId { get; init; }
    /// <summary>Empty for items without EPCs: of those only the batches are known.</summary>
    public DateOnly? CameIn { get; init; }
    public DateOnly? Expires { get; init; }
    public long Sold { get; set; }
    public long Left { get; set; }
    /// <summary>How many newer pieces were sold while these lay there. Only pieces whose EPC was really read count.</summary>
    public long Passed { get; set; }
    /// <summary>expired, front, soon, first, behind, or empty when there is nothing to do.</summary>
    public string Do { get; set; } = "";
    internal DateTime Since { get; set; } = DateTime.MaxValue;
    internal List<(DateTime At, long Qty)> Read { get; } = [];
}

/// <summary>First in, first out. A customer cannot see which piece on the shelf is the older one. The EPC can.</summary>
public static class Fifo
{
    public const int SoonDays = 30;

    /// <summary>What was sold between two dates and what is left now, lot by lot, the oldest of each item first. Items with something to do come first.</summary>
    public static async Task<List<Lot>> Lots(Db db, Guid? store, DateOnly from, DateOnly to, DateTime now, Guid? item = null)
    {
        var stores = await db.Stores.AsNoTracking().ToDictionaryAsync(s => s.Id);
        var left = await db.RfidTags.AsNoTracking().Where(t => t.Status == "in-stock" && (store == null || t.StoreId == store) && (item == null || t.VariantId == item))
            .GroupBy(t => new { t.StoreId, t.VariantId, t.Expires, t.CreatedAt }).Select(g => new { g.Key.StoreId, g.Key.VariantId, g.Key.Expires, g.Key.CreatedAt, N = g.Count() }).ToListAsync();
        var sold = await (from t in db.RfidTags.AsNoTracking() join s in db.Sales on t.SaleId equals s.Id
                          where t.Status == "sold" && !s.Voided && s.BusinessDate >= @from && s.BusinessDate <= to && (store == null || s.StoreId == store) && (item == null || t.VariantId == item)
                          group t by new { s.StoreId, t.VariantId, t.Expires, t.CreatedAt, t.Guessed, s.SoldAt } into g
                          select new { g.Key.StoreId, g.Key.VariantId, g.Key.Expires, g.Key.CreatedAt, g.Key.Guessed, g.Key.SoldAt, N = g.Count() }).ToListAsync();
        var untagged = await (from b in db.Batches.AsNoTracking() join v in db.Variants on b.VariantId equals v.Id
                              where b.Remaining > 0 && (store == null || b.StoreId == store) && (item == null || b.VariantId == item) && (!v.Product!.TrackRfid || v.Product.Serialized || v.Product.SoldByWeight || v.Product.Kind != "standard")
                              group b by new { b.StoreId, b.VariantId, b.Expires } into g select new { g.Key.StoreId, g.Key.VariantId, g.Key.Expires, N = g.Sum(b => b.Remaining) }).ToListAsync();

        var lots = new Dictionary<(Guid, Guid, DateOnly?, DateOnly?), Lot>();
        Lot Of(Guid s, Guid v, DateOnly? expires, DateTime? at)
        {
            DateOnly? day = at is { } t ? stores[s].DateAt(t) : null;
            if (!lots.TryGetValue((s, v, day, expires), out var lot)) lots[(s, v, day, expires)] = lot = new Lot { StoreId = s, VariantId = v, CameIn = day, Expires = expires };
            if (at is { } came && came < lot.Since) lot.Since = came;
            return lot;
        }
        foreach (var x in left) Of(x.StoreId, x.VariantId, x.Expires, x.CreatedAt).Left += x.N * 1000L;
        foreach (var x in sold)
        {
            var lot = Of(x.StoreId, x.VariantId, x.Expires, x.CreatedAt);
            lot.Sold += x.N * 1000L;
            if (!x.Guessed) lot.Read.Add((x.SoldAt, x.N * 1000L));
        }
        // Where pieces have no EPC their batches are all there is. A serialized item has both: its pieces are above already.
        foreach (var x in untagged.Where(x => !lots.Keys.Any(k => k.Item1 == x.StoreId && k.Item2 == x.VariantId))) lots[(x.StoreId, x.VariantId, null, x.Expires)] = new Lot { StoreId = x.StoreId, VariantId = x.VariantId, Expires = x.Expires, Left = x.N };

        var items = new List<(int Rank, List<Lot> Lots)>();
        foreach (var g in lots.Values.GroupBy(l => (l.StoreId, l.VariantId)))
        {
            var row = (g.All(l => l.Expires is not null) ? g.OrderBy(l => l.Expires).ThenBy(l => l.CameIn) : g.OrderBy(l => l.CameIn).ThenBy(l => l.Expires ?? DateOnly.MaxValue)).ToList();
            var today = stores[g.Key.StoreId].DateAt(now);
            var oldest = row.FindIndex(l => l.Left > 0);
            var several = row.Count(l => l.Left > 0) > 1;
            for (var i = 0; i < row.Count; i++)
            {
                var lot = row[i];
                if (lot.Left <= 0) continue;
                lot.Passed = row.Skip(i + 1).SelectMany(l => l.Read).Where(r => r.At > lot.Since).Sum(r => r.Qty);
                lot.Do = lot.Expires < today ? "expired" : lot.Passed > 0 ? "front" : lot.Expires <= today.AddDays(SoonDays) ? "soon" : !several ? "" : i == oldest ? "first" : "behind";
            }
            items.Add((row.Min(l => Rank(l.Do)), row));
        }
        return [.. items.OrderBy(x => x.Rank).SelectMany(x => x.Lots)];
    }

    private static int Rank(string what) => what switch { "expired" => 0, "front" => 1, "soon" => 2, "first" or "behind" => 3, _ => 4 };

    public static string Say(Lot l) => l.Do switch
    {
        "expired" => "Expired. Take it off the shelf.",
        "front" => $"Bring it to the front. {Money.ShowQty(l.Passed)} newer sold first.",
        "soon" => "Expires soon. Sell it first.",
        "first" => "Older. Keep it in front.",
        "behind" => "Newer. Keep it behind.",
        _ => "",
    };
}

/// <summary>When stock is low, critical or too high, in thousandths. From the settings.</summary>
public sealed record Limits(long Critical, long Low, long High)
{
    /// <summary>out, critical, low, high, or empty. Low is below the limit for the shop, or at the item's own reorder level.</summary>
    public string Mark(long onHand, long reorderPoint, bool known = true) =>
        onHand <= 0 ? "out" : onHand < Critical ? "critical" : (known && onHand < Low) || (reorderPoint > 0 && onHand <= reorderPoint) ? "low" : High > 0 && onHand > High ? "high" : "";
}

/// <summary>One item at one store.</summary>
public sealed class LevelRow
{
    public Guid VariantId { get; set; }
    public Guid StoreId { get; set; }
    public string Store { get; set; } = "";
    public string Name { get; set; } = "";
    public string Label { get; set; } = "";
    public string Sku { get; set; } = "";
    public string Unit { get; set; } = "";
    public long OnHand { get; set; }
    public long ReorderPoint { get; set; }
    /// <summary>False for an item this store never had.</summary>
    public bool Known { get; set; }

    /// <summary>Every item in use, at every store in use.</summary>
    public static IQueryable<LevelRow> All(Db db, Guid? store) =>
        from v in db.Variants.AsNoTracking() from s in db.Stores
        where v.Active && v.Product!.Active && v.Product.Kind == "standard" && s.Active && (store == null || s.Id == store)
        let level = db.StockLevels.Where(l => l.VariantId == v.Id && l.StoreId == s.Id).Select(l => (long?)l.OnHand).FirstOrDefault()
        select new LevelRow { VariantId = v.Id, StoreId = s.Id, Store = s.Name, Name = v.Product!.Name, Label = v.Label, Sku = v.Sku, Unit = v.Product.Unit, OnHand = level ?? 0, ReorderPoint = v.ReorderPoint, Known = level != null };

    /// <summary>The same rule as <see cref="Limits.Mark"/>, for the database. An item this store never had is not low there.</summary>
    public static IQueryable<LevelRow> Low(Db db, Guid? store, Limits limits)
    {
        var low = limits.Low;
        return All(db, store).Where(x => x.Known && (x.OnHand < low || (x.ReorderPoint > 0 && x.OnHand <= x.ReorderPoint)));
    }
}
