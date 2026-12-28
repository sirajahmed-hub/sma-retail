using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

/// <param name="Kind">items, clients, suppliers or invoices.</param>
/// <param name="Ids">These ones. Without it, everything that <paramref name="Q"/> and <paramref name="By"/> find.</param>
/// <param name="Only">These and no others: what was ticked before is not any more.</param>
public record FlagBody(string Kind, bool On, Guid[]? Ids = null, string? Q = null, string? By = null, bool Only = false);
public record ActiveBody(bool Active);
public record ManyActiveBody(bool Active, Guid[] Ids);
public record IdsBody(Guid[] Ids);

/// <summary>The Browse tabs of the Inventory, Clients and Suppliers windows: every column, any order, and the tick in front of each row.</summary>
public static class BrowseEndpoints
{
    /// <summary>In the order asked for. Equal rows are kept apart by their id, so no row shows on two pages.</summary>
    public static IQueryable<T> Sort<T>(this IQueryable<T> rows, Expression<Func<T, object?>> by, bool? desc) where T : Entity =>
        rows.InOrder(by, desc).ThenBy(x => x.Id);

    /// <summary>In the order of one column. Rows with nothing in it come last, so the first thing seen is what was asked for.</summary>
    public static IOrderedQueryable<T> InOrder<T>(this IQueryable<T> rows, Expression<Func<T, object?>> by, bool? desc = false)
    {
        if (desc == true) return rows.OrderByDescending(by);
        var value = by.Body is UnaryExpression { NodeType: ExpressionType.Convert } u ? u.Operand : by.Body;
        if (value.Type != typeof(string) && Nullable.GetUnderlyingType(value.Type) is null) return rows.OrderBy(by);
        Expression blank = Expression.Equal(value, Expression.Constant(null, value.Type));
        if (value.Type == typeof(string)) blank = Expression.OrElse(blank, Expression.Equal(value, Expression.Constant("")));
        return rows.OrderBy(Expression.Lambda<Func<T, bool>>(blank, by.Parameters)).ThenBy(by);
    }

    private sealed record Moves(Guid Item, Guid Store, long Added, long Sold, long TakenOut);

    /// <summary>What went in and out for each item and store. Returns and voided sales are taken off what was sold, so added - taken out - sold = left.</summary>
    private static async Task<List<Moves>> Moved(IQueryable<StockMove> rows) =>
        [.. (await rows.GroupBy(m => new { m.VariantId, m.StoreId, Sale = m.Kind == "sale" || m.Kind == "return" || m.Kind == "void" })
            .Select(g => new { g.Key.VariantId, g.Key.StoreId, g.Key.Sale, In = g.Sum(m => m.Qty > 0 ? m.Qty : 0), Out = g.Sum(m => m.Qty < 0 ? -m.Qty : 0) }).ToListAsync())
            .GroupBy(m => (m.VariantId, m.StoreId)).Select(g => new Moves(g.Key.VariantId, g.Key.StoreId, g.Where(m => !m.Sale).Sum(m => m.In), g.Where(m => m.Sale).Sum(m => m.Out - m.In), g.Where(m => !m.Sale).Sum(m => m.Out)))];

    /// <summary>Only the items that are low, out or high. Anything else in <paramref name="show"/> leaves the list as it is.</summary>
    private static IQueryable<Variant> OfLevel(IQueryable<Variant> query, Db db, string? show, Guid? store, Limits limits)
    {
        var (low, high) = (limits.Low, limits.High);
        var kept = query.Where(v => v.Product!.Kind == "standard");
        return show switch
        {
            // An item that was never kept here is not low here, whatever its reorder level.
            "low" => kept.Where(v => (v.ReorderPoint > 0 && db.StockLevels.Any(l => l.VariantId == v.Id && (store == null || l.StoreId == store)) && db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store)).Sum(l => l.OnHand) <= v.ReorderPoint)
                || db.StockLevels.Any(l => l.VariantId == v.Id && (store == null || l.StoreId == store) && l.OnHand < low)),
            "high" => kept.Where(v => high > 0 && db.StockLevels.Any(l => l.VariantId == v.Id && (store == null || l.StoreId == store) && l.OnHand > high)),
            "out" => kept.Where(v => db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store)).Sum(l => l.OnHand) <= 0),
            _ => query,
        };
    }

    public static void Map(RouteGroupBuilder api)
    {
        // "Has anything changed?" Open pages ask this every few seconds, so it reads nothing from the tables. As text, because it is too long for a number in a browser.
        api.MapGet("/live", (Versions versions) => new { Version = versions.Live.ToString() }).Needs();

        string[] viewers = [Perm.Products, Perm.Stock, Perm.Purchasing, Perm.Rfid, Perm.Reports];

        api.MapGet("/inventory", async (string? q, string? by, string? show, bool? ticked, Guid? storeId, Guid? categoryId, string? sort, bool? desc, int? skip, int? take, Db db, Current me, TimeProvider clock, SettingsStore settings) =>
        {
            var store = me.StoreFilter(storeId);
            var seesCost = me.Can(Perm.Cost);
            var query = db.Variants.AsNoTracking().Where(v => show == "off" ? !v.Active || !v.Product!.Active : v.Active && v.Product!.Active);
            if (categoryId is { } dept) query = query.Where(v => v.Product!.CategoryId == dept);
            if (show == "flagged" || ticked == true) query = query.Where(v => v.Flagged);
            var limits = await settings.Limits();
            query = await OfLevel(query, db, show, store, limits).Typed(db, q, by);
            Expression<Func<Variant, object?>> order = sort switch
            {
                "code" => v => v.Sku,
                "dept" => v => db.Categories.Where(c => c.Id == v.Product!.CategoryId).Select(c => c.Name).FirstOrDefault(),
                "supplier" => v => db.Suppliers.Where(s => s.Id == v.Product!.SupplierId).Select(s => s.Name).FirstOrDefault(),
                "category" => v => v.Product!.SubCategory,
                "size" => v => v.Label,
                "stock" => v => db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store)).Sum(l => l.OnHand),
                "price" => v => v.Price,
                "cost" when seesCost => v => v.Cost,
                "barcode" => v => v.Barcode,
                "bin" => v => v.Bin,
                "updated" => v => v.UpdatedAt,
                _ => v => v.Product!.Name,
            };
            IQueryable<Variant> sorted = query.InOrder(order, desc).ThenBy(v => v.Product!.Name).ThenBy(v => v.Sku);
            if (sort == "epc")
            {
                // The first EPC of every item is found in one go. Asked item by item it takes seconds.
                var epcs = db.RfidTags.Where(t => (store == null || t.StoreId == store) && (t.Status == "in-stock" || t.Status == "missing")).GroupBy(t => t.VariantId).Select(g => new { Id = g.Key, Epc = g.Min(t => t.Epc) });
                var with = from v in query join e in epcs on v.Id equals e.Id into found from e in found.DefaultIfEmpty() select new { v, e.Epc };
                sorted = (desc == true ? with.OrderByDescending(x => x.Epc) : with.OrderBy(x => x.Epc == null).ThenBy(x => x.Epc)).ThenBy(x => x.v.Product!.Name).ThenBy(x => x.v.Sku).Select(x => x.v);
            }
            var total = await query.CountAsync();
            var rows = await sorted.Skip(Math.Max(0, skip ?? 0)).Take(Math.Clamp(take ?? 100, 1, 500)).Select(v => new
            {
                v.Id, v.ProductId, v.Flagged, Photo = db.Photos.Where(p => p.OwnerId == v.ProductId).Select(p => (DateTime?)p.ChangedAt).FirstOrDefault(), v.Product!.Name, v.Sku, v.Barcode, v.Label, v.Product.Kind, v.Product.ServiceType, v.Product.Serialized, v.Product.SoldByWeight, v.Product.Unit, v.Product.SubCategory, v.CaseQty, v.Bin,
                v.Price, v.Price2, v.Price3, v.Price4, v.Break2, v.Break3, v.Break4, v.ReorderPoint, v.ReorderQty, v.BaseStock, v.ShipWeight, v.CommissionType, v.Commission, v.MaxCommission, v.UpdatedAt, v.Active,
                Sizes = v.Product.Variants.Count(x => x.Active),
                Dept = db.Categories.Where(c => c.Id == v.Product.CategoryId).Select(c => c.Name).FirstOrDefault(), DeptColour = db.Categories.Where(c => c.Id == v.Product.CategoryId).Select(c => c.Colour).FirstOrDefault(),
                Supplier = db.Suppliers.Where(s => s.Id == v.Product.SupplierId).Select(s => s.Name).FirstOrDefault(),
                SupplierCode = db.ItemSuppliers.Where(i => i.ProductId == v.ProductId && i.Rank == 1).Select(i => i.Code).FirstOrDefault(),
                TaxNumber = db.TaxRates.Where(t => t.Id == v.Product.TaxRateId).Select(t => t.Number).FirstOrDefault(), TaxBp = db.TaxRates.Where(t => t.Id == v.Product.TaxRateId).Select(t => t.RateBp).FirstOrDefault(),
                OnHand = db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store)).Sum(l => l.OnHand),
                Cost = seesCost ? v.Cost : (long?)null,
                AvgCost = !seesCost ? null : db.StockLevels.Any(l => l.VariantId == v.Id && (store == null || l.StoreId == store) && l.OnHand > 0)
                    ? (long?)((db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store) && l.OnHand > 0).Sum(l => l.OnHand * l.AvgCost) + db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store) && l.OnHand > 0).Sum(l => l.OnHand) / 2) / db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store) && l.OnHand > 0).Sum(l => l.OnHand))
                    : db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store)).Select(l => (long?)l.AvgCost).FirstOrDefault(),
                Epcs = db.RfidTags.Count(t => t.VariantId == v.Id && (store == null || t.StoreId == store) && (t.Status == "in-stock" || t.Status == "missing")),
                Epc = db.RfidTags.Where(t => t.VariantId == v.Id && (store == null || t.StoreId == store) && (t.Status == "in-stock" || t.Status == "missing")).OrderBy(t => t.Epc).Select(t => t.Epc).FirstOrDefault(),
                OnOrder = db.PurchaseOrders.Where(o => (store == null || o.StoreId == store) && (o.Status == "ordered" || o.Status == "part-received")).SelectMany(o => o.Lines).Where(l => l.VariantId == v.Id).Sum(l => l.Qty - l.Received),
                CustomerOrders = db.CustomerOrders.Where(o => o.VariantId == v.Id && o.Status == "open" && (store == null || o.StoreId == store)).Sum(o => o.Qty),
                Substitute = db.Variants.Where(x => x.Id == v.SubstituteId).Select(x => x.Sku).FirstOrDefault(), TagAlong = db.Variants.Where(x => x.Id == v.TagAlongId).Select(x => x.Sku).FirstOrDefault(), Parent = db.Variants.Where(x => x.Id == v.CaseId).Select(x => x.Sku).FirstOrDefault(),
            }).ToListAsync();
            var ids = rows.Select(r => r.Id).ToList();
            var moves = (await Moved(db.StockMoves.AsNoTracking().Where(m => ids.Contains(m.VariantId) && (store == null || m.StoreId == store)))).ToLookup(m => m.Item);
            // Low, critical or too much, store by store. With several stores in one line the worst one is told, and where it is.
            var levels = (await (from l in db.StockLevels.AsNoTracking() join s in db.Stores on l.StoreId equals s.Id
                                 where ids.Contains(l.VariantId) && s.Active && (store == null || l.StoreId == store) orderby s.Code select new { l.VariantId, s.Code, l.OnHand }).ToListAsync()).ToLookup(l => l.VariantId);
            string[] worst = ["out", "critical", "low", "high", ""];
            var marks = rows.Where(r => r.Kind == "standard").Select(r =>
            {
                var each = levels[r.Id].Select(l => (l.Code, Mark: limits.Mark(l.OnHand, r.ReorderPoint))).ToList();
                var mark = each.Count == 0 ? "out" : worst.First(m => each.Any(x => x.Mark == m));
                return new { r.Id, Mark = mark, Where = each.All(x => x.Mark == mark) ? "" : string.Join(", ", each.Where(x => x.Mark == mark).Select(x => x.Code)) };
            }).Where(m => m.Mark != "").ToList();
            // What sold this year (YTDTOTAL and YTDGROSS), only for the rows asked for.
            var january = new DateOnly(clock.GetUtcNow().Year, 1, 1);
            var sold = await (from l in db.SaleLines.AsNoTracking()
                              join s in db.Sales on l.SaleId equals s.Id
                              where ids.Contains(l.VariantId) && !s.Voided && s.BusinessDate >= january && (store == null || s.StoreId == store)
                              group l by l.VariantId into g
                              select new { g.Key, Qty = g.Sum(l => l.Qty), Gross = g.Sum(l => l.Total - l.Tax) }).ToDictionaryAsync(g => g.Key);
            var picked = await db.Variants.CountAsync(v => v.Flagged && (show == "off" ? !v.Active || !v.Product!.Active : v.Active && v.Product!.Active));
            return new { Total = total, Ticked = picked, Rows = rows, Years = sold.Values.Select(g => new { Id = g.Key, g.Qty, g.Gross }), Moves = moves.Select(g => new { Id = g.Key, Added = g.Sum(m => m.Added), Sold = g.Sum(m => m.Sold) }), Marks = marks };
        }).Needs(viewers);

        // How many items the Low, Out of stock and High buttons above the list would show.
        api.MapGet("/inventory/levels", async (Guid? storeId, Db db, Current me, SettingsStore settings) =>
        {
            var store = me.StoreFilter(storeId);
            var limits = await settings.Limits();
            Task<int> Count(string show) => OfLevel(db.Variants.AsNoTracking().Where(v => v.Active && v.Product!.Active), db, show, store, limits).CountAsync();
            return new { Low = await Count("low"), Out = await Count("out"), High = await Count("high") };
        }).Needs(viewers);

        // "Check stock": scan or type any of an item's codes, and see how many came in, how many were sold and how many are left.
        api.MapGet("/inventory/check", async (string? code, Guid? id, Guid? storeId, Db db, Current me) =>
        {
            var store = me.StoreFilter(storeId);
            var typed = (code ?? "").Trim().ToUpperInvariant();
            // Some scanners send a 12-digit barcode with a 0 in front, and Excel drops that 0. Both are the same barcode.
            var other = !typed.All(char.IsAsciiDigit) ? typed : typed.Length == 12 ? "0" + typed : typed.Length == 13 && typed[0] == '0' ? typed[1..] : typed;
            var (found, by) = (id, "");
            RfidTag? piece = null;
            if (found is null)
            {
                if (typed == "") throw new Refuse("code.needed", "Scan or type a SKU, a barcode or an EPC.");
                if (await db.Variants.Where(v => v.Sku == typed).Select(v => (Guid?)v.Id).FirstOrDefaultAsync() is { } sku) (found, by) = (sku, "SKU");
                else if (await db.Variants.Where(v => v.Barcode == typed || v.Barcode == other).OrderByDescending(v => v.Barcode == typed).Select(v => (Guid?)v.Id).FirstOrDefaultAsync() is { } barcode) (found, by) = (barcode, "barcode");
                else if (Epc.Clean(typed) is { } epc && await db.RfidTags.AsNoTracking().FirstOrDefaultAsync(t => t.Epc == epc) is { } tag) (found, by, piece) = (tag.VariantId, "EPC", tag);
                else if (await db.RfidTags.AsNoTracking().Where(t => t.Serial == typed).Take(2).ToListAsync() is [var only]) (found, by, piece) = (only.VariantId, "serial number", only);
            }
            var like = new List<object>();
            if (found is null)
            {
                // Not a whole code. It may be a part of one, or of a name.
                var some = await (await db.Variants.AsNoTracking().Where(v => v.Active && v.Product!.Active).Typed(db, typed)).OrderBy(v => v.Product!.Name).ThenBy(v => v.Sku).Take(20)
                    .Select(v => new { v.Id, v.Product!.Name, v.Label, v.Sku, v.Barcode, v.Product.Kind, OnHand = db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store)).Sum(l => l.OnHand) }).ToListAsync();
                if (some.Count == 1) found = some[0].Id; else like.AddRange(some);
            }
            if (found is null) return (object)new { By = by, Item = (object?)null, Stores = Array.Empty<object>(), Piece = (object?)null, Like = like };

            var item = await db.Variants.AsNoTracking().Where(v => v.Id == found).Select(v => new
            {
                v.Id, v.ProductId, v.Product!.Name, v.Label, v.Sku, v.Barcode, v.Price, v.Bin, v.ReorderPoint, v.Product.Kind, v.Product.Unit, v.Product.TrackExpiry, v.Product.TrackRfid, v.Product.Serialized, v.Product.SoldByWeight, Active = v.Active && v.Product.Active, Supplier = db.Suppliers.Where(s => s.Id == v.Product.SupplierId).Select(s => s.Name).FirstOrDefault(),
                Dept = db.Categories.Where(c => c.Id == v.Product.CategoryId).Select(c => c.Name).FirstOrDefault(), DeptColour = db.Categories.Where(c => c.Id == v.Product.CategoryId).Select(c => c.Colour).FirstOrDefault(), Photo = db.Photos.Where(p => p.OwnerId == v.ProductId).Select(p => (DateTime?)p.ChangedAt).FirstOrDefault(),
                Epcs = db.RfidTags.Count(t => t.VariantId == v.Id && (store == null || t.StoreId == store) && (t.Status == "in-stock" || t.Status == "missing")),
                Epc = db.RfidTags.Where(t => t.VariantId == v.Id && (store == null || t.StoreId == store) && (t.Status == "in-stock" || t.Status == "missing")).OrderBy(t => t.Epc).Select(t => t.Epc).FirstOrDefault(),
            }).FirstOrDefaultAsync() ?? throw Refuse.NotFound("That item");
            var moved = (await Moved(db.StockMoves.AsNoTracking().Where(m => m.VariantId == found && (store == null || m.StoreId == store)))).ToDictionary(m => m.Store);
            var left = await db.StockLevels.AsNoTracking().Where(l => l.VariantId == found).ToDictionaryAsync(l => l.StoreId, l => l.OnHand);
            var stores = await db.Stores.AsNoTracking().Where(s => (store == null || s.Id == store) && s.Active).OrderBy(s => s.Name).Select(s => new { s.Id, s.Name }).ToListAsync();
            return new
            {
                By = by, Item = item, Like = like,
                Stores = stores.Select(s => new { s.Id, s.Name, Added = moved.GetValueOrDefault(s.Id)?.Added ?? 0, Sold = moved.GetValueOrDefault(s.Id)?.Sold ?? 0, TakenOut = moved.GetValueOrDefault(s.Id)?.TakenOut ?? 0, Left = left.GetValueOrDefault(s.Id) }).ToList(),
                Piece = piece is null ? null : new { piece.Epc, piece.Serial, piece.Status, Store = await db.Stores.Where(s => s.Id == piece.StoreId).Select(s => s.Name).FirstOrDefaultAsync() },
            };
        }).Needs(viewers);

        // The small pictures in the lists. The address changes with the picture, so each one is fetched once.
        api.MapGet("/photos/{id:guid}", async (Guid id, Db db, HttpContext ctx) =>
        {
            var data = await db.Photos.Where(p => p.OwnerId == id && db.Products.Any(x => x.Id == id)).Select(p => p.Data).FirstOrDefaultAsync() ?? throw Refuse.NotFound("That photo");
            ctx.Response.Headers.CacheControl = "private, max-age=31536000, immutable";
            return Results.Bytes(data, Photo.Kind(data));
        }).Needs([.. viewers, Perm.Sell]);

        // "Del": a sold item stays on record, so it is switched off and disappears from the lists and the tills.
        api.MapPost("/inventory/{id:guid}/active", async (Guid id, ActiveBody b, Db db, Current me, StockService stock, RfidService rfid, Audit audit, TimeProvider clock) =>
        {
            await SetActive([id], b.Active, db, me, stock, rfid, audit, clock);
            return Results.NoContent();
        }).Needs(Perm.Products);

        // What every store still has of these items, whichever store is being looked at: a deleted item is gone from all of them.
        api.MapPost("/inventory/left", async (IdsBody b, Db db) =>
        {
            if (b.Ids is not { Length: > 0 and <= 500 }) throw new Refuse("items.many", "Choose between 1 and 500 items at a time.");
            return await (from l in db.StockLevels.AsNoTracking() join s in db.Stores on l.StoreId equals s.Id
                          where b.Ids.Contains(l.VariantId) && l.OnHand > 0 orderby s.Code select new { l.VariantId, Store = s.Name, l.OnHand }).ToListAsync();
        }).Needs(Perm.Products);

        // The ticked items together: all of them, or none when something is wrong.
        api.MapPost("/inventory/active", async (ManyActiveBody b, Db db, Current me, StockService stock, RfidService rfid, Audit audit, TimeProvider clock) =>
        {
            if (b.Ids is not { Length: > 0 and <= 500 }) throw new Refuse("items.many", "Choose between 1 and 500 items at a time.");
            return new { Changed = await SetActive(b.Ids, b.Active, db, me, stock, rfid, audit, clock) };
        }).Needs(Perm.Products);

        api.MapGet("/clients", async (string? q, string? by, string? show, bool? ticked, string? sort, bool? desc, int? skip, int? take, Db db) =>
        {
            var query = (await Clients(db, q, by, show)).AsNoTracking();
            if (ticked == true) query = query.Where(c => c.Flagged);
            Expression<Func<Customer, object?>> order = sort switch
            {
                "number" => c => c.Number, "balance" => c => c.Balance, "points" => c => c.Points, "credit" => c => c.CreditLimit, "level" => c => c.PriceLevel,
                _ => PartyOrder<Customer>(sort),
            };
            return new
            {
                Total = await query.CountAsync(), Ticked = await db.Customers.CountAsync(c => c.Flagged && c.Active == (show != "off")), Owed = await query.SumAsync(c => c.Balance),
                Rows = await query.Sort(order, desc).Skip(Math.Max(0, skip ?? 0)).Take(Math.Clamp(take ?? 100, 1, 500)).Select(c => new
                {
                    c.Id, c.Flagged, c.Number, c.Name, c.FirstName, c.LastName, c.Title, c.Company, c.Address1, c.Address2, c.City, c.State, c.Zip, c.Country, c.Phone, c.Ext, c.Fax, c.Mobile, c.Email, c.Website, c.ClientType, c.Birthday, c.LastPurchase, c.LastMailing,
                    c.ExemptTax1, c.ExemptTax2, c.PriceLevel, c.DiscountBp, c.AccountNo, c.CreditLimit, c.Balance, c.Points, c.Expiry, c.ShipTo, c.Active,
                }).ToListAsync(),
            };
        }).Needs(Perm.Customers, Perm.Money);

        api.MapGet("/suppliers/browse", async (string? q, string? by, string? show, bool? ticked, string? sort, bool? desc, int? skip, int? take, Db db) =>
        {
            var query = (await Sellers(db, q, by, show)).AsNoTracking();
            if (ticked == true) query = query.Where(s => s.Flagged);
            Expression<Func<Supplier, object?>> order = sort switch
            {
                "number" => s => s.Code, "items" => s => db.ItemSuppliers.Count(i => i.SupplierId == s.Id), "balance" => s => db.SupplierEntries.Where(e => e.SupplierId == s.Id).Sum(e => e.Amount),
                _ => PartyOrder<Supplier>(sort),
            };
            return new
            {
                Total = await query.CountAsync(), Ticked = await db.Suppliers.CountAsync(s => s.Flagged && s.Active == (show != "off")),
                Rows = await query.Sort(order, desc).Skip(Math.Max(0, skip ?? 0)).Take(Math.Clamp(take ?? 100, 1, 500)).Select(s => new
                {
                    s.Id, s.Flagged, s.Code, s.Name, s.FirstName, s.LastName, s.Title, s.Company, s.Address1, s.Address2, s.City, s.State, s.Zip, s.Country, s.Phone, s.Ext, s.Fax, s.Mobile, s.Email, s.Website, s.ClientType, s.Birthday, s.LastPurchase, s.LastMailing,
                    s.AccountNo, s.DiscountBp, s.CreditLimit, s.Active, Items = db.ItemSuppliers.Count(i => i.SupplierId == s.Id), Owed = db.SupplierEntries.Where(e => e.SupplierId == s.Id).Sum(e => e.Amount),
                }).ToListAsync(),
            };
        }).Needs(Perm.Purchasing, Perm.Money);

        // "Del" for a client or supplier. Their sales and payments stay on record, so they are switched off.
        api.MapPost("/clients/{id:guid}/active", async (Guid id, ActiveBody b, ClientService clients) => { await clients.Change(id, new ClientBody(Active: b.Active)); return Results.NoContent(); }).Needs(Perm.Customers);
        api.MapPost("/suppliers/{id:guid}/active", async (Guid id, ActiveBody b, ClientService clients) => { await clients.ChangeSupplier(id, new ClientBody(Active: b.Active)); return Results.NoContent(); }).Needs(Perm.Purchasing);

        // Several together: all of them, or none when something is wrong.
        async Task<object> Each(ManyActiveBody b, Func<Guid, ClientBody, Task> change)
        {
            if (b.Ids is not { Length: > 0 and <= 500 }) throw new Refuse("items.many", "Choose between 1 and 500 at a time.");
            var ids = b.Ids.Distinct().ToList();
            foreach (var id in ids) await change(id, new ClientBody(Active: b.Active, Flagged: false));
            return new { Changed = ids.Count };
        }
        api.MapPost("/clients/active", (ManyActiveBody b, ClientService clients) => Each(b, clients.Change)).Needs(Perm.Customers);
        api.MapPost("/suppliers/active", (ManyActiveBody b, ClientService clients) => Each(b, clients.ChangeSupplier)).Needs(Perm.Purchasing);

        // The ticks. They say which rows are selected, and change nothing else.
        api.MapPost("/flags", async (FlagBody b, Db db, Current me) =>
        {
            void Need(params string[] perms) { if (!perms.Any(me.Can)) throw new Refuse("auth.denied", "Your role does not allow this.", 403); }
            var ids = b.Ids;
            if (ids is { Length: > 5000 }) throw new Refuse("flags.many", "That is too many at once.");
            if (b.Only && (ids is null || !b.On)) throw new Refuse("flags.only", "Say which rows to select.");
            async Task<object> Tick<T>(IQueryable<T> rows, IQueryable<T> all) where T : class
            {
                if (b.Only) await all.Where(v => EF.Property<bool>(v, "Flagged") && !ids!.Contains(EF.Property<Guid>(v, "Id"))).ExecuteUpdateAsync(x => x.SetProperty(v => EF.Property<bool>(v, "Flagged"), false));
                return new { Changed = await rows.Where(v => EF.Property<bool>(v, "Flagged") != b.On).ExecuteUpdateAsync(x => x.SetProperty(v => EF.Property<bool>(v, "Flagged"), b.On)) };
            }
            var everything = ids is null && !b.On && string.IsNullOrWhiteSpace(b.Q); // all ticks off, also those of deleted rows
            switch (b.Kind)
            {
                case "items":
                    Need(Perm.Products, Perm.Stock, Perm.Purchasing);
                    return await Tick(everything ? db.Variants : ids is null ? await db.Variants.Where(v => v.Active && v.Product!.Active).Typed(db, b.Q, b.By) : db.Variants.Where(v => ids.Contains(v.Id)), db.Variants);
                case "clients":
                    Need(Perm.Customers);
                    return await Tick(everything ? db.Customers : ids is null ? await Clients(db, b.Q, b.By, null) : db.Customers.Where(v => ids.Contains(v.Id)), db.Customers);
                case "suppliers":
                    Need(Perm.Purchasing);
                    return await Tick(everything ? db.Suppliers : ids is null ? await Sellers(db, b.Q, b.By, null) : db.Suppliers.Where(v => ids.Contains(v.Id)), db.Suppliers);
                case "invoices":
                    Need(Perm.Customers, Perm.Money);
                    var invoices = InvoiceEndpoints.Fitting(db, me, null, null, "all", null);
                    return await Tick(everything ? invoices : ids is null ? await InvoiceEndpoints.Found(db, me, b.Q, b.By, null, null) : invoices.Where(s => ids.Contains(s.Id)), invoices);
                default: throw new Refuse("flags.kind", "That list has no flags.");
            }
        }).Needs(Perm.Products, Perm.Stock, Perm.Purchasing, Perm.Customers, Perm.Money);
    }

    private static Expression<Func<T, object?>> PartyOrder<T>(string? sort) where T : Party => sort switch
    {
        "first" => c => c.FirstName, "last" => c => c.LastName, "company" => c => c.Company, "title" => c => c.Title, "address" => c => c.Address1, "city" => c => c.City, "state" => c => c.State, "zip" => c => c.Zip, "country" => c => c.Country,
        "phone" => c => c.Phone, "mobile" => c => c.Mobile, "email" => c => c.Email, "type" => c => c.ClientType, "birthday" => c => c.Birthday, "lastPurchase" => c => c.LastPurchase, "lastMailing" => c => c.LastMailing, "account" => c => c.AccountNo, "discount" => c => c.DiscountBp,
        _ => c => c.Name,
    };

    /// <summary>
    /// Deletes items, or puts them back. What was sold and moved stays on record: a deleted item leaves the lists and the tills, its stock goes to nothing in every store,
    /// and its tags are free for other items. Its tick goes too, so that it is not in the next lot by accident.
    /// </summary>
    private static async Task<int> SetActive(Guid[] ids, bool active, Db db, Current me, StockService stock, RfidService rfid, Audit audit, TimeProvider clock)
    {
        var wanted = ids.Distinct().ToList();
        var items = await db.Variants.Include(v => v.Product).ThenInclude(p => p!.Variants).Where(v => wanted.Contains(v.Id)).OrderBy(v => v.Sku).ToListAsync();
        if (items.Count != wanted.Count) throw Refuse.NotFound("That item");
        Dictionary<Guid, long> taken = [];
        Dictionary<Guid, int> free = [];
        if (!active)
        {
            var away = await db.TransferLines.Where(l => wanted.Contains(l.VariantId) && db.Transfers.Any(t => t.Id == l.TransferId && t.Status == "sent")).Select(l => l.VariantId).ToListAsync();
            if (items.FirstOrDefault(v => away.Contains(v.Id)) is { } sent) throw new Refuse("item.transit", $"{SalesService.Describe(sent)} is on its way to another store. Receive it there first, then delete it.");
            foreach (var l in await db.StockLevels.Where(l => wanted.Contains(l.VariantId) && l.OnHand != 0).ToListAsync())
            {
                taken[l.VariantId] = taken.GetValueOrDefault(l.VariantId) + l.OnHand;
                await stock.Move(l.StoreId, l.VariantId, -l.OnHand, "adjust", null, me.UserId, "The item was deleted");
            }
            free = await rfid.Free(wanted);
        }
        foreach (var v in items)
        {
            v.Active = active; v.Flagged = false; v.UpdatedAt = clock.GetUtcNow().UtcDateTime;
            v.Product!.Active = v.Product.Variants.Any(x => x.Active);
            await audit.Write(active ? "item.on" : "item.off", v.Sku, SalesService.Describe(v) + (taken.TryGetValue(v.Id, out var n) ? $", {Money.ShowQty(n)} taken out of stock" : "") + (free.TryGetValue(v.Id, out var tags) ? $", {tags} tags free" : ""));
        }
        return items.Count;
    }

    private static IQueryable<T> Show<T>(IQueryable<T> rows, string? show) where T : Party => show switch { "flagged" => rows.Where(c => c.Active && c.Flagged), "off" => rows.Where(c => !c.Active), _ => rows.Where(c => c.Active) };

    private static IQueryable<T> Named<T>(IQueryable<T> rows, string like, string? by) where T : Party => by switch
    {
        "first" => rows.Where(c => EF.Functions.Like(c.FirstName, like)),
        "last" => rows.Where(c => EF.Functions.Like(c.LastName, like)),
        "company" => rows.Where(c => EF.Functions.Like(c.Company, like)),
        "city" => rows.Where(c => EF.Functions.Like(c.City, like)),
        "phone" => rows.Where(c => EF.Functions.Like(c.Phone, like) || EF.Functions.Like(c.Mobile, like)),
        "type" => rows.Where(c => EF.Functions.Like(c.ClientType, like)),
        "account" => rows.Where(c => EF.Functions.Like(c.AccountNo, like)),
        _ => rows.Where(c => EF.Functions.Like(c.Name, like) || EF.Functions.Like(c.Company, like) || EF.Functions.Like(c.FirstName, like) || EF.Functions.Like(c.LastName, like) || EF.Functions.Like(c.Phone, like) || EF.Functions.Like(c.Mobile, like)
            || EF.Functions.Like(c.City, like) || EF.Functions.Like(c.Email, like) || EF.Functions.Like(c.ClientType, like) || EF.Functions.Like(c.AccountNo, like)),
    };

    /// <summary>The people and companies that fit. A first name, a last name and a company count alike as a beginning.</summary>
    private static async Task<IQueryable<T>> Fitting<T>(IQueryable<T> rows, string? q, string? by) where T : Party
    {
        var words = Common.Words(q);
        if (words.Length == 0) return rows;
        foreach (var w in words) rows = Named(rows, Common.Like(w), by);
        var start = Common.Start(q!);
        if (!string.IsNullOrEmpty(by)) return await rows.Best(Named(rows, start, by));
        var second = rows;
        foreach (var word in words.Select(Common.Word)) second = second.Where(c => EF.Functions.Like(" " + c.Name, word) || EF.Functions.Like(" " + c.Company, word) || EF.Functions.Like(" " + c.City, word) || EF.Functions.Like(" " + c.ClientType, word));
        return await rows.Best(rows.Where(c => EF.Functions.Like(c.Name, start) || EF.Functions.Like(c.FirstName, start) || EF.Functions.Like(c.LastName, start) || EF.Functions.Like(c.Company, start)
            || EF.Functions.Like(c.AccountNo, start) || EF.Functions.Like(c.Phone, start) || EF.Functions.Like(c.Mobile, start)), second);
    }

    private static async Task<IQueryable<Customer>> Clients(Db db, string? q, string? by, string? show)
    {
        var rows = Show(db.Customers, show);
        if (show == "owing") rows = rows.Where(c => c.Balance > 0);
        if (by != "number") return await Fitting(rows, q, by);
        foreach (var w in Common.Words(q)) rows = rows.Where(c => c.Number.ToString() == w);
        return rows;
    }

    private static async Task<IQueryable<Supplier>> Sellers(Db db, string? q, string? by, string? show)
    {
        var rows = Show(db.Suppliers, show);
        if (by != "number") return await Fitting(rows, q, by);
        foreach (var w in Common.Words(q)) rows = rows.Where(s => EF.Functions.Like(s.Code, Common.Like(w)));
        return rows;
    }
}
