using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;

namespace SmaRetail.Services;

/// <summary>The only way stock changes. Writes the ledger row, then keeps the running level and batches in step.</summary>
public sealed class StockService(Db db, TimeProvider clock)
{
    public async Task<StockLevel> Level(Guid storeId, Guid variantId)
    {
        var level = await db.StockLevels.FindAsync(storeId, variantId);
        if (level is not null) return level;
        level = new StockLevel { StoreId = storeId, VariantId = variantId };
        // Until something is received here, the product's listed cost is the best estimate.
        level.AvgCost = await db.Variants.Where(v => v.Id == variantId).Select(v => v.Cost).FirstOrDefaultAsync();
        db.StockLevels.Add(level);
        return level;
    }

    /// <summary>Returns the unit cost used for the movement.</summary>
    public async Task<long> Move(Guid storeId, Guid variantId, long qty, string kind, Guid? refId, Guid? userId, string note = "",
        long? unitCost = null, DateTime? at = null, string? batchNo = null, DateOnly? expires = null, Guid? id = null, Dictionary<DateOnly, long>? read = null)
    {
        if (qty == 0) return unitCost ?? 0;
        var level = await Level(storeId, variantId);
        var cost = unitCost ?? level.AvgCost;
        if (qty > 0 && unitCost is { } incoming)
        {
            // Weighted average. Stock below zero carries no value to average with.
            var have = Math.Max(level.OnHand, 0);
            level.AvgCost = Domain.Pricing.DivRound((Int128)level.AvgCost * have + (Int128)incoming * qty, (Int128)have + qty);
        }
        level.OnHand += qty;
        db.StockMoves.Add(new StockMove
        {
            Id = id ?? Guid.CreateVersion7(), StoreId = storeId, VariantId = variantId, Qty = qty, UnitCost = cost, Kind = kind, RefId = refId, Note = note,
            At = at ?? clock.GetUtcNow().UtcDateTime, UserId = userId,
        });

        if (expires is { } date && qty > 0)
            db.Batches.Add(new Batch { StoreId = storeId, VariantId = variantId, BatchNo = batchNo ?? "", Expires = date, Remaining = qty });
        else if (qty < 0)
            await TakeFromBatches(storeId, variantId, -qty, read);
        return cost;
    }

    /// <summary>
    /// When too few are on the shelf but there is an unopened case of them, the case is opened: one case less, and as many single ones more as it holds.
    /// Returns the items whose stock changed.
    /// </summary>
    public async Task<List<Guid>> OpenCases(Guid storeId, Guid variantId, long qty, Guid? refId, Guid? userId, DateTime? at = null)
    {
        var level = await Level(storeId, variantId);
        if (level.OnHand >= qty || await db.Variants.FindAsync(variantId) is not { CaseId: { } caseId } || await db.Variants.FindAsync(caseId) is not { CaseQty: > 0 } box) return [];
        var cases = Math.Min((await Level(storeId, caseId)).OnHand / 1000, (qty - level.OnHand + box.CaseQty - 1) / box.CaseQty);
        if (cases <= 0) return [];
        var batch = (await NextBatches(storeId, caseId, 1000)).FirstOrDefault();
        var cost = await Move(storeId, caseId, -cases * 1000, "case", refId, userId, "Case opened", at: at);
        await Move(storeId, variantId, cases * box.CaseQty, "case", refId, userId, $"From a case, {box.Sku}", Domain.Pricing.DivRound((Int128)cost * 1000, box.CaseQty), at, batch.No, batch.Qty > 0 ? batch.Expires : null);
        return [caseId, variantId];
    }

    /// <summary>Which batches this many would be taken from, so their expiry dates can go with them to another store.</summary>
    public async Task<List<(string No, DateOnly Expires, long Qty)>> NextBatches(Guid storeId, Guid variantId, long qty)
    {
        var taken = new List<(string, DateOnly, long)>();
        foreach (var b in await db.Batches.Where(b => b.StoreId == storeId && b.VariantId == variantId && b.Remaining > 0).OrderBy(b => b.Expires).ToListAsync())
        {
            if (qty == 0) break;
            var take = Math.Min(qty, b.Remaining);
            taken.Add((b.BatchNo, b.Expires, take));
            qty -= take;
        }
        return taken;
    }

    /// <summary>Pieces whose EPC was read leave the batch they belong to. For the others, the batch that expires first is assumed to leave first.</summary>
    private async Task TakeFromBatches(Guid storeId, Guid variantId, long qty, Dictionary<DateOnly, long>? read)
    {
        await db.Batches.Where(b => b.StoreId == storeId && b.VariantId == variantId && b.Remaining > 0).LoadAsync();
        foreach (var (date, n) in read ?? [])
        {
            var left = Math.Min(n, qty);
            foreach (var b in db.Batches.Local.Where(b => b.StoreId == storeId && b.VariantId == variantId && b.Expires == date && b.Remaining > 0).ToList())
            {
                var take = Math.Min(left, b.Remaining);
                b.Remaining -= take; left -= take; qty -= take;
            }
        }
        if (qty == 0) return;
        foreach (var b in db.Batches.Local.Where(b => b.StoreId == storeId && b.VariantId == variantId && b.Remaining > 0).OrderBy(b => b.Expires).ToList())
        {
            var take = Math.Min(qty, b.Remaining);
            b.Remaining -= take;
            qty -= take;
            if (qty == 0) break;
        }
    }

    /// <summary>A piece with an expiry date that comes back goes into its batch again.</summary>
    public async Task BackToBatch(RfidTag tag)
    {
        if (tag.Expires is not { } date) return;
        var same = await db.Batches.Where(b => b.StoreId == tag.StoreId && b.VariantId == tag.VariantId && b.Expires == date).OrderByDescending(b => b.Remaining).FirstOrDefaultAsync()
            ?? db.Batches.Local.FirstOrDefault(b => b.StoreId == tag.StoreId && b.VariantId == tag.VariantId && b.Expires == date);
        if (same is null) db.Batches.Add(new Batch { StoreId = tag.StoreId, VariantId = tag.VariantId, Expires = date, Remaining = 1000 });
        else same.Remaining += 1000;
    }

    /// <summary>What leaves the shelf when one of these is sold: itself, or a bundle's contents.</summary>
    public async Task<List<(Guid VariantId, long Qty)>> Contents(Guid variantId, long qty)
    {
        var parts = await db.BundleItems.AsNoTracking().Where(b => b.BundleVariantId == variantId).ToListAsync();
        List<(Guid Id, long Qty)> all = parts.Count == 0 ? [(variantId, qty)] : [.. parts.Select(p => (p.ComponentVariantId, Domain.Pricing.DivRound((Int128)p.Qty * qty, 1000)))];
        var ids = all.Select(a => a.Id).ToList();
        var services = await db.Variants.Where(v => ids.Contains(v.Id) && v.Product!.Kind == "service").Select(v => v.Id).ToListAsync();
        return [.. all.Where(a => !services.Contains(a.Id))];
    }

    public static long Value(long qty, long unitCost) => Domain.Pricing.DivRound((Int128)qty * unitCost, 1000);
}

public sealed class Numbers(Db db)
{
    /// <summary>Safe because every change runs in its own exclusive transaction.</summary>
    public async Task<long> Next<T>(System.Linq.Expressions.Expression<Func<T, long>> number) where T : class =>
        (await db.Set<T>().Select(number).OrderByDescending(n => n).FirstOrDefaultAsync()) is var n and > 0 ? n + 1 : 1001;
}
