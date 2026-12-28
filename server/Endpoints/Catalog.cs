using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

/// <summary>One size or colour. Anything optional that is left out stays as it was. For another item, all zeros means "none".</summary>
public record VariantBody(Guid? Id, string? Label, string? Sku, string? Barcode, long Price, long? Cost, long ReorderPoint, long ReorderQty, bool Active, long? InStock = null, string? Bin = null,
    long? Price2 = null, long? Price3 = null, long? Price4 = null, long? Break2 = null, long? Break3 = null, long? Break4 = null,
    long? BaseStock = null, long? CaseQty = null, Guid? CaseId = null, Guid? SubstituteId = null, Guid? TagAlongId = null, long? ShipWeight = null, string? CommissionType = null, long? Commission = null, long? MaxCommission = null,
    long? SalePrice = null, DateOnly? SaleFrom = null, DateOnly? SaleTo = null, int? BonusBuy = null, int? BonusGet = null, string[]? Tags = null);
public record KnownBody(string[] Codes);
public record ReadingBody(Guid Window, string Code);
public record ItemSupplierBody(Guid SupplierId, string? Code, long Cost);
public record BundleBody(Guid VariantId, long Qty);
public record ProductBody(string Name, Guid CategoryId, Guid TaxRateId, Guid? SupplierId, string Kind, string Unit, bool SoldByWeight, bool TrackExpiry, bool TrackRfid, bool Active,
    VariantBody[] Variants, BundleBody[]? Contents, Guid? StockStoreId = null, bool GiveEpcs = false, bool Serialized = false, string? Notes = null,
    string? SubCategory = null, string? ServiceType = null, string? SaleMessage = null, string? ReceiptMessage = null, string? Picture = null, ItemSupplierBody[]? Suppliers = null);
public record CategoryBody(string Name, string Colour);
public record PromotionBody(string Name, string Kind, string Scope, Guid? ScopeId, int PercentBp, long Amount, int BuyQty, int GetQty, long MinSpend, string? Coupon,
    DateOnly? FromDate, DateOnly? ToDate, int Days, Guid? StoreId, bool Active);
/// <param name="Levels">Also change the Level 2, 3 and 4 prices of items that have them.</param>
public record PriceBody(Guid[] VariantIds, int ChangeBp, long RoundTo, bool Apply, bool Levels = false);

public static class CatalogEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        string[] viewers = [Perm.Products, Perm.Stock, Perm.Purchasing, Perm.Rfid, Perm.Reports];

        api.MapGet("/products", async (string? q, string? by, Guid? categoryId, bool? inactive, int? page, Db db, Current me) =>
        {
            var query = db.Products.AsNoTracking().Where(p => (inactive == true || p.Active) && (categoryId == null || p.CategoryId == categoryId));
            if (!string.IsNullOrWhiteSpace(q))
            {
                var found = db.Variants.Matching(db, q, by).Select(v => v.ProductId);
                query = query.Where(p => found.Contains(p.Id));
            }
            var seesCost = me.Can(Perm.Cost);
            var store = me.User!.StoreId;
            return new
            {
                Total = await query.CountAsync(),
                Rows = await query.OrderBy(p => p.Name).Skip(Math.Max(0, page ?? 0) * 50).Take(50).Select(p => new
                {
                    p.Id, p.Name, p.Kind, p.Unit, p.Active, p.TrackRfid, p.TrackExpiry, p.Serialized, p.SoldByWeight, p.CategoryId,
                    Category = db.Categories.Where(c => c.Id == p.CategoryId).Select(c => c.Name).FirstOrDefault(), p.SubCategory,
                    Supplier = db.Suppliers.Where(s => s.Id == p.SupplierId).Select(s => s.Name).FirstOrDefault(),
                    TaxBp = db.TaxRates.Where(t => t.Id == p.TaxRateId).Select(t => t.RateBp).FirstOrDefault(),
                    Variants = p.Variants.OrderBy(v => v.Sku).Select(v => new
                    {
                        v.Id, v.Label, v.Sku, v.Barcode, v.Price, Cost = seesCost ? v.Cost : (long?)null, v.Active, v.ReorderPoint,
                        OnHand = db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store)).Sum(l => l.OnHand),
                        Epcs = db.RfidTags.Count(t => t.VariantId == v.Id && (store == null || t.StoreId == store) && (t.Status == "in-stock" || t.Status == "missing")),
                        Epc = db.RfidTags.Where(t => t.VariantId == v.Id && (store == null || t.StoreId == store) && (t.Status == "in-stock" || t.Status == "missing")).OrderBy(t => t.Epc).Select(t => t.Epc).FirstOrDefault(),
                    }).ToList(),
                }).AsSplitQuery().ToListAsync(),
            };
        }).Needs(viewers);

        // A light list for pickers: every sellable item with its code and stock.
        api.MapGet("/variants", async (string? q, string? by, Guid? storeId, bool? rfid, Db db, Current me) =>
        {
            var store = me.StoreFilter(storeId);
            var seesCost = me.Can(Perm.Cost) || me.Can(Perm.Purchasing);
            return await (await db.Variants.AsNoTracking().Where(v => v.Active && v.Product!.Active && v.Product.Kind != "bundle" && (rfid == null || v.Product.Kind == "standard") && (rfid != true || v.Product.TrackRfid)).Typed(db, q, by))
                .OrderBy(v => v.Product!.Name).ThenBy(v => v.Sku).Take(40)
                .Select(v => new
                {
                    v.Id, v.Product!.Name, v.Label, v.Sku, v.Barcode, v.Price, Cost = seesCost ? v.Cost : (long?)null, v.Product.TrackExpiry, v.Product.TrackRfid, v.Product.SoldByWeight, v.Product.Serialized, v.Product.Kind, v.Product.Unit,
                    v.ReorderQty, OnHand = db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store)).Sum(l => l.OnHand),
                }).ToListAsync();
        }).Needs(viewers);

        api.MapGet("/products/{id:guid}", async (Guid id, Db db, Current me) =>
        {
            var p = await db.Products.AsNoTracking().Include(p => p.Variants).FirstOrDefaultAsync(p => p.Id == id) ?? throw Refuse.NotFound("That product");
            var vids = p.Variants.Select(v => v.Id).ToList();
            var seesCost = me.Can(Perm.Cost);
            var store = me.User!.StoreId;
            var epcs = await db.RfidTags.Where(t => vids.Contains(t.VariantId) && (store == null || t.StoreId == store) && (t.Status == "in-stock" || t.Status == "missing"))
                .GroupBy(t => t.VariantId).Select(g => new { g.Key, N = g.Count(), First = g.Min(t => t.Epc) }).ToDictionaryAsync(g => g.Key);
            var offers = await db.Promotions.AsNoTracking().Where(o => o.FromItem != "" && o.ScopeId != null && vids.Contains(o.ScopeId.Value)).ToListAsync();
            var linked = p.Variants.SelectMany(v => new[] { v.CaseId, v.SubstituteId, v.TagAlongId }).OfType<Guid>().ToList();
            var names = await db.Variants.Where(v => linked.Contains(v.Id)).Select(v => new { v.Id, Name = v.Product!.Name + (v.Label == "" ? "" : ", " + v.Label) }).ToDictionaryAsync(v => v.Id, v => v.Name);
            object? Link(Guid? other) => other is { } o && names.TryGetValue(o, out var called) ? new { Id = o, Name = called } : null;
            Promotion? Offer(Guid v, string from) => offers.FirstOrDefault(o => o.ScopeId == v && o.FromItem == from && o.Active);
            return new
            {
                p.Id, p.Name, p.CategoryId, p.TaxRateId, p.SupplierId, p.Kind, p.Unit, p.SoldByWeight, p.TrackExpiry, p.TrackRfid, p.Serialized, p.Notes, p.Active,
                p.SubCategory, p.ServiceType, p.SaleMessage, p.ReceiptMessage, Picture = Photo.Address(await db.Photos.Where(x => x.OwnerId == id).Select(x => x.Data).FirstOrDefaultAsync()),
                Suppliers = await db.ItemSuppliers.AsNoTracking().Where(i => i.ProductId == id).OrderBy(i => i.Rank)
                    .Select(i => new { i.SupplierId, Name = db.Suppliers.Where(s => s.Id == i.SupplierId).Select(s => s.Name).FirstOrDefault(), i.Code, Cost = seesCost ? i.Cost : 0 }).ToListAsync(),
                Variants = p.Variants.OrderBy(v => v.Sku).Select(v => new { v.Id, v.Label, v.Sku, v.Barcode, v.Price, Cost = seesCost ? v.Cost : (long?)null, v.ReorderPoint, v.ReorderQty, v.Active, v.Bin, v.Price2, v.Price3, v.Price4, v.Break2, v.Break3, v.Break4, Epcs = epcs.GetValueOrDefault(v.Id)?.N ?? 0, Epc = epcs.GetValueOrDefault(v.Id)?.First,
                    v.BaseStock, v.CaseQty, Case = Link(v.CaseId), Substitute = Link(v.SubstituteId), TagAlong = Link(v.TagAlongId), v.ShipWeight, v.CommissionType, v.Commission, v.MaxCommission, v.UpdatedAt,
                    Sale = Offer(v.Id, "sale") is { } s ? new { Price = s.Amount, s.FromDate, s.ToDate } : null, Bonus = Offer(v.Id, "bonus") is { } o ? new { o.BuyQty, o.GetQty } : null }),
                Contents = await (from b in db.BundleItems where vids.Contains(b.BundleVariantId) join v in db.Variants on b.ComponentVariantId equals v.Id
                                  select new { VariantId = v.Id, b.Qty, v.Sku, Name = v.Product!.Name + (v.Label == "" ? "" : ", " + v.Label) }).ToListAsync(),
                Prices = await (from c in db.PriceChanges where vids.Contains(c.VariantId) orderby c.At descending
                                select new { c.VariantId, c.Level, c.Price, c.At, By = db.Users.Where(u => u.Id == c.UserId).Select(u => u.FullName).FirstOrDefault() }).Take(20).ToListAsync(),
            };
        }).Needs(viewers);

        // What the system itself keeps about each size: what is coming, what came last, and what sold in each month.
        // They are of the store that is shown, like the list the item was opened from.
        api.MapGet("/products/{id:guid}/figures", async (Guid id, Guid? storeId, Db db, Current me, TimeProvider clock) =>
        {
            var store = me.StoreFilter(storeId);
            var own = me.User!.StoreId;
            var stores = await db.Stores.AsNoTracking().Where(s => s.Active && (own == null || s.Id == own)).OrderBy(s => s.Name).Select(s => new { s.Id, s.Name }).ToListAsync();
            var seesCost = me.Can(Perm.Cost);
            var year = clock.GetUtcNow().Year;
            var vids = await db.Variants.Where(v => v.ProductId == id).OrderBy(v => v.Sku).Select(v => v.Id).ToListAsync();
            if (vids.Count == 0) throw Refuse.NotFound("That product");
            var sold = await (from l in db.SaleLines.AsNoTracking() join s in db.Sales on l.SaleId equals s.Id
                              where vids.Contains(l.VariantId) && !s.Voided && s.BusinessDate.Year >= year - 1 && (store == null || s.StoreId == store)
                              group l by new { l.VariantId, s.BusinessDate.Year, s.BusinessDate.Month } into g
                              select new { g.Key.VariantId, g.Key.Year, g.Key.Month, Qty = g.Sum(l => l.Qty), Gross = g.Sum(l => l.Total - l.Tax) }).ToListAsync();
            var epcs = await db.RfidTags.Where(t => vids.Contains(t.VariantId) && (store == null || t.StoreId == store) && (t.Status == "in-stock" || t.Status == "missing"))
                .GroupBy(t => t.VariantId).Select(g => new { g.Key, N = g.Count(), First = g.Min(t => t.Epc) }).ToDictionaryAsync(g => g.Key);
            var rows = new List<object>();
            foreach (var v in vids)
            {
                var everywhere = await db.StockLevels.AsNoTracking().Where(l => l.VariantId == v && (own == null || l.StoreId == own)).ToListAsync();
                var levels = everywhere.Where(l => store == null || l.StoreId == store).ToList();
                var orders = db.PurchaseOrders.AsNoTracking().Where(o => (store == null || o.StoreId == store) && (o.Status == "ordered" || o.Status == "part-received") && o.Lines.Any(l => l.VariantId == v && l.Received < l.Qty));
                var last = await db.StockMoves.AsNoTracking().Where(m => m.VariantId == v && m.Kind == "received" && (store == null || m.StoreId == store)).OrderByDescending(m => m.At).Select(m => new { m.At, m.Qty, m.UnitCost, m.RefId }).FirstOrDefaultAsync();
                var onHand = levels.Sum(l => l.OnHand);
                var mine = sold.Where(s => s.VariantId == v).ToList();
                rows.Add(new
                {
                    Id = v, OnHand = onHand, Epcs = epcs.GetValueOrDefault(v)?.N ?? 0, Epc = epcs.GetValueOrDefault(v)?.First,
                    Stores = stores.Select(s => new { s.Id, s.Name, OnHand = everywhere.Where(l => l.StoreId == s.Id).Sum(l => l.OnHand) }),
                    AvgCost = !seesCost ? (long?)null : levels.Sum(l => Math.Max(0, l.OnHand)) is > 0 and var n ? Domain.Pricing.DivRound(levels.Aggregate((Int128)0, (sum, l) => sum + (Int128)l.AvgCost * Math.Max(0, l.OnHand)), n) : levels.FirstOrDefault()?.AvgCost,
                    OnOrder = await orders.SelectMany(o => o.Lines).Where(l => l.VariantId == v).SumAsync(l => l.Qty - l.Received), OrderedOn = await orders.MaxAsync(o => (DateTime?)o.CreatedAt),
                    LastShipment = last?.At, LastReceived = last?.Qty, LastSupplier = last?.RefId is { } po ? await (from o in db.PurchaseOrders join s in db.Suppliers on o.SupplierId equals s.Id where o.Id == po select s.Name).FirstOrDefaultAsync() : null,
                    LastSold = await db.StockMoves.Where(m => m.VariantId == v && m.Kind == "sale" && (store == null || m.StoreId == store)).MaxAsync(m => (DateTime?)m.At),
                    CustomerOrders = await db.CustomerOrders.Where(o => o.VariantId == v && o.Status == "open" && (store == null || o.StoreId == store)).SumAsync(o => o.Qty),
                    Months = Enumerable.Range(1, 12).Select(m => new { Month = m, Qty = mine.Where(s => s.Year == year && s.Month == m).Sum(s => s.Qty), Gross = mine.Where(s => s.Year == year && s.Month == m).Sum(s => s.Gross) }),
                    Year = year, YearQty = mine.Where(s => s.Year == year).Sum(s => s.Qty), YearGross = mine.Where(s => s.Year == year).Sum(s => s.Gross), LastYearQty = mine.Where(s => s.Year < year).Sum(s => s.Qty), LastYearGross = mine.Where(s => s.Year < year).Sum(s => s.Gross),
                });
            }
            return rows;
        }).Needs(viewers);

        // The second way to divide the goods is free text, so the ones in use are offered again.
        api.MapGet("/sub-categories", async (Db db) => await db.Products.Where(p => p.SubCategory != "").Select(p => p.SubCategory).Distinct().OrderBy(x => x).Take(300).ToListAsync()).Needs(viewers);

        api.MapPost("/products", async (ProductBody b, Db db, Current me, StockService stock, RfidService rfid, Audit audit, TimeProvider clock) =>
        {
            var p = new Product();
            var given = 0;
            db.Products.Add(p);
            await Save(p, b, db, me, audit, clock, isNew: true);
            // What is already on the shelf can be entered with the item. It is stock like any other, so it needs the right to add stock.
            foreach (var (v, x) in p.Variants.Zip(b.Variants).Where(z => z.Second.InStock is not (null or 0)))
            {
                var store = b.StockStoreId ?? throw new Refuse("store.needed", "Choose the store that has this stock.");
                if (!me.Can(Perm.Stock)) throw new Refuse("auth.denied", "Your role does not allow adding stock.", 403);
                me.NeedStore(store);
                if (!await db.Stores.AnyAsync(s => s.Id == store && s.Active)) throw Refuse.NotFound("That store");
                if (p.Kind == "bundle") throw new Refuse("stock.bundle", "A bundle has no stock of its own. Add stock to the items inside it.");
                if (p.Kind == "service") throw new Refuse("stock.service", "A service has no stock to count.");
                if (p.Serialized) throw new Refuse("serial.needed", "Save the item first. Then add its stock with the serial numbers.");
                if (p.TrackExpiry) throw new Refuse("receive.expiry", "Save the item first. Then add its stock with the expiry date.");
                var qty = Common.Qty(x.InStock!.Value, "The quantity in stock");
                var entry = Guid.CreateVersion7();
                // The EPCs that were read from the pieces. Unless the system gives the rest, there has to be one for every piece.
                var read = x.Tags ?? [];
                if (x.Tags is not null && !b.GiveEpcs && read.Length * 1000L != qty) throw new Refuse("epc.needed", $"{SalesService.Describe(v)} needs the EPC of each piece. {read.Length} of {Money.ShowQty(qty)} read.");
                var epcs = read.Length > 0 || (b.GiveEpcs && p.TrackRfid) ? await rfid.Give(v, store, [.. read.Select(e => new PieceIn(e))], b.GiveEpcs ? Math.Max(0, WholePieces(qty) - read.Length) : 0, qty, entry) : [];
                await stock.Move(store, v.Id, qty, "opening", null, me.UserId, "Entered with the new item", v.Cost, id: entry);
                epcs.AddRange(await rfid.Settle(store, v.Id, entry));
                await audit.Write("stock.adjusted", v.Sku, $"{Money.ShowQty(qty)}: Entered with the new item" + (epcs.Count > 0 ? $", {epcs.Count} EPCs given" : ""), store);
                given += epcs.Count;
            }
            return new { p.Id, Epcs = given };
        }).Needs(Perm.Products);

        // Which SKUs and barcodes of a list are in the inventory already, before anyone reads the tags of those pieces.
        api.MapPost("/products/known", async (KnownBody b, Db db, Current me) =>
        {
            if (b.Codes is not { Length: <= 5000 }) throw new Refuse("import.many", "Ask for at most 5,000 codes at a time.");
            var codes = b.Codes.Select(c => c.Trim().ToUpperInvariant()).Where(c => c != "").Distinct().ToList();
            var store = me.User!.StoreId;
            return await db.Variants.AsNoTracking().Where(v => codes.Contains(v.Sku) || (v.Barcode != null && codes.Contains(v.Barcode))).OrderBy(v => v.Sku).Select(v => new
            {
                v.Id, v.ProductId, Photo = db.Photos.Where(p => p.OwnerId == v.ProductId).Select(p => (DateTime?)p.ChangedAt).FirstOrDefault(), v.Product!.Name, v.Label, v.Sku, v.Barcode, v.Product.Kind, v.Product.SoldByWeight, v.Product.TrackExpiry, v.Product.Serialized, Active = v.Active && v.Product.Active,
                OnHand = db.StockLevels.Where(l => l.VariantId == v.Id && (store == null || l.StoreId == store)).Sum(l => l.OnHand),
                Stores = db.StockLevels.Where(l => l.VariantId == v.Id && l.OnHand != 0 && (store == null || l.StoreId == store)).Select(l => new { l.StoreId, l.OnHand }).ToList(),
            }).AsSplitQuery().ToListAsync();
        }).Needs(Perm.Products);

        // Two people can work through one list at two computers. Each says what it is reading, and hears what the others are reading.
        api.MapPost("/products/reading", (ReadingBody b, ReadingNow reading, Current me) =>
            b.Code is not { Length: <= 200 } ? throw new Refuse("import.code", "That is not an item of a list.") : reading.Tell(me.User!.Id, b.Window, me.User.FullName, b.Code.Trim().ToUpperInvariant())).Needs(Perm.Products);

        api.MapPut("/products/{id:guid}", async (Guid id, ProductBody b, Db db, Current me, RfidService rfid, Audit audit, TimeProvider clock) =>
        {
            var p = await db.Products.Include(p => p.Variants).FirstOrDefaultAsync(p => p.Id == id) ?? throw Refuse.NotFound("That product");
            var had = RfidService.EachHasEpc(p);
            await Save(p, b, db, me, audit, clock, isNew: false);
            // Switched on just now: what is in stock already gets its EPCs at once.
            var given = 0;
            if (!had && RfidService.EachHasEpc(p))
                foreach (var v in p.Variants)
                    foreach (var store in await db.StockLevels.Where(l => l.VariantId == v.Id).Select(l => l.StoreId).ToListAsync()) given += (await rfid.Settle(store, v.Id)).Count;
            return new { p.Id, Epcs = given };
        }).Needs(Perm.Products);

        // Change many prices at once. Shows the result first; nothing is saved until Apply is true.
        api.MapPost("/prices", async (PriceBody b, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            if (b.VariantIds is not { Length: > 0 and <= 5000 }) throw new Refuse("prices.none", "Choose at least one product.");
            if (b.ChangeBp is < -9000 or > 50000) throw new Refuse("prices.change", "Change prices by between -90% and +500%.");
            var step = Math.Clamp(b.RoundTo, 1, 100_000);
            var vs = await db.Variants.Include(v => v.Product).Where(v => b.VariantIds.Contains(v.Id)).OrderBy(v => v.Sku).ToListAsync();
            long Changed(long price) => Domain.Pricing.DivRound(Domain.Pricing.DivRound((Int128)price * (10000 + b.ChangeBp), 10000), step) * step;
            var rows = vs.Select(v => (V: v, New: Changed(v.Price))).ToList();
            if (b.Apply)
            {
                foreach (var (v, price) in rows.Where(r => r.New != r.V.Price)) SetPrice(db, me, clock, v, price);
                if (b.Levels) foreach (var v in vs) for (var level = 2; level <= 4; level++) if (v.LevelPrice(level) is > 0 and var old && Changed(old) != old) SetPrice(db, me, clock, v, Changed(old), level);
                await audit.Write("prices.changed", $"{rows.Count(r => r.New != r.V.Price)} prices", $"{b.ChangeBp / 100m:+0.##;-0.##}%");
            }
            return rows.Select(r => new { r.V.Id, Name = SalesService.Describe(r.V), r.V.Sku, Before = b.Apply ? (long?)null : r.V.Price, After = r.New });
        }).Needs(Perm.Products);

        api.MapGet("/categories", async (Db db) => await db.Categories.AsNoTracking().OrderBy(c => c.Name)
            .Select(c => new { c.Id, c.Name, c.Colour, Products = db.Products.Count(p => p.CategoryId == c.Id && p.Active) }).ToListAsync()).Needs(viewers);

        api.MapPost("/categories", async (CategoryBody b, Db db) => { var c = new Category(); Fill(c, b); db.Categories.Add(c); await db.SaveChangesAsync(); return new { c.Id }; }).Needs(Perm.Products);
        api.MapPut("/categories/{id:guid}", async (Guid id, CategoryBody b, Db db) => { Fill(await db.Categories.FindAsync(id) ?? throw Refuse.NotFound("That department"), b); return Results.NoContent(); }).Needs(Perm.Products);
        api.MapDelete("/categories/{id:guid}", async (Guid id, Db db) =>
        {
            if (await db.Products.AnyAsync(p => p.CategoryId == id)) throw new Refuse("in.use", "Move its products to another department first.", 409);
            db.Categories.Remove(await db.Categories.FindAsync(id) ?? throw Refuse.NotFound("That department"));
            return Results.NoContent();
        }).Needs(Perm.Products);

        api.MapGet("/tax-rates", async (Db db) => await db.TaxRates.AsNoTracking().OrderBy(t => t.RateBp).ToListAsync()).Needs();

        api.MapGet("/promotions", async (Db db) => await db.Promotions.AsNoTracking().OrderByDescending(p => p.Active).ThenBy(p => p.Name).Select(p => new
        {
            p.Id, p.Name, p.Kind, p.Scope, p.ScopeId, p.PercentBp, p.Amount, p.BuyQty, p.GetQty, p.MinSpend, p.Coupon, p.FromDate, p.ToDate, p.Days, p.StoreId, p.Active,
            ScopeName = p.Scope == "category" ? db.Categories.Where(c => c.Id == p.ScopeId).Select(c => c.Name).FirstOrDefault()
                : p.Scope == "variant" ? db.Variants.Where(v => v.Id == p.ScopeId).Select(v => v.Product!.Name + (v.Label == "" ? "" : ", " + v.Label)).FirstOrDefault() : null,
        }).ToListAsync()).Needs(Perm.Products, Perm.Reports);

        api.MapPost("/promotions", async (PromotionBody b, Db db, Audit audit) =>
        {
            var p = new Promotion();
            await Fill(p, b, db);
            db.Promotions.Add(p);
            await audit.Write("offer.added", p.Name, p.Kind, p.StoreId);
            return new { p.Id };
        }).Needs(Perm.Products);

        api.MapPut("/promotions/{id:guid}", async (Guid id, PromotionBody b, Db db, Audit audit) =>
        {
            var p = await db.Promotions.FindAsync(id) ?? throw Refuse.NotFound("That offer");
            await Fill(p, b, db);
            await audit.Write("offer.changed", p.Name, p.Active ? "on" : "off", p.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Products);
    }

    public static int WholePieces(long qty) => qty % 1000 == 0 && qty / 1000 <= int.MaxValue ? (int)(qty / 1000) : throw new Refuse("epc.whole", "Enter whole pieces, so each one can have its own EPC.");

    private static async Task Save(Product p, ProductBody b, Db db, Current me, Audit audit, TimeProvider clock, bool isNew)
    {
        p.Name = Common.Text(b.Name, "The product name");
        if (b.Kind is not ("standard" or "bundle" or "service")) throw new Refuse("product.kind", "Choose a product type.");
        if (!isNew && b.Kind != p.Kind) throw new Refuse("product.kind", "An item cannot change its type later. Make a new one.");
        if (!await db.Categories.AnyAsync(c => c.Id == b.CategoryId)) throw new Refuse("product.category", "Choose a department.");
        // The till refuses to sell anything without a tax rate, so a product cannot be saved without one.
        if (!await db.TaxRates.AnyAsync(t => t.Id == b.TaxRateId && t.Active)) throw new Refuse("tax.not_configured", "Choose a tax rate. Pick \"No tax\" if none applies.");
        if (b.SupplierId is { } sid && !await db.Suppliers.AnyAsync(s => s.Id == sid)) throw Refuse.NotFound("That supplier");
        if (b.Variants is not { Length: > 0 and <= 200 }) throw new Refuse("product.variants", "A product needs at least one item to sell.");
        if (b.Kind == "bundle" && (b.Variants.Length != 1 || b.Contents is not { Length: > 0 })) throw new Refuse("product.bundle", "A bundle has one price and at least one item inside.");
        p.CategoryId = b.CategoryId; p.TaxRateId = b.TaxRateId; p.Kind = b.Kind; p.Unit = Common.Text(b.Unit, "The unit", 12);
        p.SoldByWeight = b.SoldByWeight; p.Active = b.Active;
        p.TrackExpiry = b.TrackExpiry && b.Kind == "standard";
        p.Serialized = b.Serialized && b.Kind == "standard" && !b.SoldByWeight;
        p.TrackRfid = (b.TrackRfid || p.Serialized) && b.Kind == "standard" && !b.SoldByWeight;
        if (b.Notes is not null) p.Notes = Common.Text(b.Notes, "The note", 2000, required: false);
        p.SubCategory = Common.Text(b.SubCategory ?? p.SubCategory, "The category", 60, required: false);
        p.SaleMessage = Common.Text(b.SaleMessage ?? p.SaleMessage, "The message for the cashier", 300, required: false);
        p.ReceiptMessage = Common.Text(b.ReceiptMessage ?? p.ReceiptMessage, "The message on the receipt", 300, required: false);
        p.ServiceType = p.Kind != "service" ? "" : (b.ServiceType ?? p.ServiceType) is "service" or "shipping" or "rental" or "admission" or "non-stock" ? b.ServiceType ?? p.ServiceType : "service";
        await ClientService.Keep(db, p.Id, b.Picture, ClientService.BiggestThumbnail);
        await Suppliers(p, b, db, isNew);

        foreach (var x in b.Variants)
        {
            var v = x.Id is { } vid ? p.Variants.FirstOrDefault(v => v.Id == vid) ?? throw Refuse.NotFound("That size or colour") : null;
            if (v is null) { v = new Variant { ProductId = p.Id }; p.Variants.Add(v); db.Variants.Add(v); v.Price = -1; }
            v.Label = Common.Text(x.Label, "The size or colour", 60, required: false);
            v.Sku = Common.Text(x.Sku, "The SKU", 40, required: false).ToUpperInvariant();
            if (v.Sku == "") v.Sku = await NextSku(db, p);
            v.Barcode = Common.Text(x.Barcode, "The barcode", 60, required: false) is { Length: > 0 } code ? code : null;
            v.ReorderPoint = Math.Clamp(x.ReorderPoint, 0, 1_000_000_000); v.ReorderQty = Math.Clamp(x.ReorderQty, 0, 1_000_000_000); v.Active = x.Active;
            if (x.Bin is not null) v.Bin = Common.Text(x.Bin, "The place", 40, required: false);
            if (x.Cost is { } cost && (me.Can(Perm.Cost) || isNew)) v.Cost = Common.Amount(cost, "The cost");
            var before = v.Price;
            if (Common.Amount(x.Price, "The price") != before)
            {
                SetPrice(db, me, clock, v, x.Price);
                if (before >= 0) await audit.Write("price.changed", v.Sku, $"{Money.Show(before)} to {Money.Show(x.Price)}");
            }
            foreach (var (level, price) in new[] { (2, x.Price2), (3, x.Price3), (4, x.Price4) })
            {
                if (price is not { } p2 || Common.Amount(p2, "The price") == v.LevelPrice(level)) continue;
                if (!isNew) await audit.Write("price.changed", v.Sku, $"Level {level}: {Money.Show(v.LevelPrice(level))} to {Money.Show(p2)}");
                SetPrice(db, me, clock, v, p2, level);
            }
            v.BaseStock = Least(x.BaseStock, v.BaseStock); v.CaseQty = Least(x.CaseQty, v.CaseQty); v.ShipWeight = Least(x.ShipWeight, v.ShipWeight);
            v.CaseId = await Other(db, x.CaseId, v.CaseId, v, "the case"); v.SubstituteId = await Other(db, x.SubstituteId, v.SubstituteId, v, "the substitute"); v.TagAlongId = await Other(db, x.TagAlongId, v.TagAlongId, v, "the tag-along item");
            if (x.CommissionType is { } type)
            {
                v.CommissionType = type is "" or "fixed" or "price" or "profit" ? type : throw new Refuse("item.commission", "Choose how the commission is worked out.");
                v.Commission = type == "" ? 0 : Common.Amount(x.Commission ?? v.Commission, "The commission");
                if (type is "price" or "profit" && v.Commission > 10000) throw new Refuse("item.commission", "A commission is at most 100 percent.");
                v.MaxCommission = type is "price" or "profit" ? Common.Amount(x.MaxCommission ?? v.MaxCommission, "The most commission") : 0;
            }
            await Offers(p, v, x, db);
            v.UpdatedAt = clock.GetUtcNow().UtcDateTime;
            v.Break2 = Least(x.Break2, v.Break2); v.Break3 = Least(x.Break3, v.Break3); v.Break4 = Least(x.Break4, v.Break4);
            foreach (var (level, least) in new[] { (2, v.Break2), (3, v.Break3), (4, v.Break4) })
                if (least > 0 && v.LevelPrice(level) == 0) throw new Refuse("price.break", $"Enter the Level {level} price for {v.Sku} too, or leave its quantity empty.");
        }
        if (p.Variants.Where(v => v.Active).GroupBy(v => v.Label, StringComparer.OrdinalIgnoreCase).Any(g => g.Count() > 1))
            throw new Refuse("product.labels", "Two items have the same size or colour name.");

        if (b.Kind == "bundle")
        {
            var bundle = p.Variants[0];
            if (!isNew) db.BundleItems.RemoveRange(await db.BundleItems.Where(i => i.BundleVariantId == bundle.Id).ToListAsync());
            var ids = b.Contents!.Select(c => c.VariantId).ToList();
            if (ids.Distinct().Count() != ids.Count || await db.Variants.CountAsync(v => ids.Contains(v.Id) && v.Product!.Kind != "bundle") != ids.Count)
                throw new Refuse("product.bundle", "A bundle can hold each single item once, and no other bundles.");
            foreach (var c in b.Contents!) db.BundleItems.Add(new BundleItem { BundleVariantId = bundle.Id, ComponentVariantId = c.VariantId, Qty = Common.Qty(c.Qty) });
        }
        await db.SaveChangesAsync();
        await audit.Write(isNew ? "product.added" : "product.changed", p.Name, $"{p.Variants.Count} items");
    }

    /// <summary>The suppliers in order of preference. The first is the one orders go to.</summary>
    private static async Task Suppliers(Product p, ProductBody b, Db db, bool isNew)
    {
        var had = isNew ? [] : await db.ItemSuppliers.Where(i => i.ProductId == p.Id).OrderBy(i => i.Rank).ToListAsync();
        // Someone who knows only "the supplier" puts that one first and keeps the rest.
        var want = b.Suppliers?.ToList() ?? (b.SupplierId is not { } one ? [.. had.Skip(1).Select(i => new ItemSupplierBody(i.SupplierId, i.Code, i.Cost))]
            : [had.FirstOrDefault(i => i.SupplierId == one) is { } old ? new(one, old.Code, old.Cost) : new(one, "", 0), .. had.Where(i => i.SupplierId != one).Select(i => new ItemSupplierBody(i.SupplierId, i.Code, i.Cost))]);
        if (want.Count > 20 || want.Select(w => w.SupplierId).Distinct().Count() != want.Count) throw new Refuse("item.suppliers", "List each supplier once.");
        var ids = want.Select(w => w.SupplierId).ToList();
        if (await db.Suppliers.CountAsync(s => ids.Contains(s.Id)) != ids.Count) throw Refuse.NotFound("That supplier");
        db.ItemSuppliers.RemoveRange(had.Where(i => !ids.Contains(i.SupplierId)));
        foreach (var (w, n) in want.Select((w, n) => (w, n + 1)))
        {
            var row = had.FirstOrDefault(i => i.SupplierId == w.SupplierId);
            if (row is null) db.ItemSuppliers.Add(row = new ItemSupplier { ProductId = p.Id, SupplierId = w.SupplierId });
            row.Rank = n; row.Code = Common.Text(w.Code, "The supplier's code", 40, required: false);
            if (w.Cost > 0) row.Cost = Common.Amount(w.Cost, "The cost");
        }
        p.SupplierId = ids.Count > 0 ? ids[0] : null;
    }

    private static async Task<Guid?> Other(Db db, Guid? asked, Guid? now, Variant v, string what)
    {
        if (asked is not { } id) return now;
        if (id == Guid.Empty) return null;
        if (id == v.Id) throw new Refuse("item.link", $"An item cannot be {what} of itself.");
        return id == now || await db.Variants.AnyAsync(x => x.Id == id && x.Product!.Kind != "bundle") ? id : throw Refuse.NotFound("That item");
    }

    /// <summary>The sale price and the "buy some, get some" of one item. They are offers like any other, and show in Offers too.</summary>
    private static async Task Offers(Product p, Variant v, VariantBody x, Db db)
    {
        async Task<Promotion?> Offer(string from, bool wanted)
        {
            var o = await db.Promotions.FirstOrDefaultAsync(o => o.FromItem == from && o.ScopeId == v.Id);
            if (!wanted) { if (o is not null) o.Active = false; return null; }
            if (o is null) db.Promotions.Add(o = new Promotion { FromItem = from, Scope = "variant", ScopeId = v.Id });
            o.Active = true;
            return o;
        }
        var called = v.Label == "" ? p.Name : $"{p.Name}, {v.Label}";
        if (x.SalePrice is { } price && await Offer("sale", price > 0) is { } sale)
        {
            if (Common.Amount(price, "The sale price") >= v.Price) throw new Refuse("offer.value", $"The sale price of {called} is not below its price.");
            if (x.SaleFrom > x.SaleTo) throw new Refuse("offer.dates", "The last day is before the first day.");
            sale.Kind = "price"; sale.Amount = price; sale.FromDate = x.SaleFrom; sale.ToDate = x.SaleTo; sale.Name = SalesService.Clip($"Sale price, {called}", 80);
        }
        if (x.BonusBuy is { } buy && await Offer("bonus", buy > 0) is { } bonus)
        {
            if (buy > 100 || x.BonusGet is not (>= 1 and <= 100)) throw new Refuse("offer.bxgy", "Say how many to buy and how many are free.");
            bonus.Kind = "bxgy"; bonus.BuyQty = buy; bonus.GetQty = x.BonusGet!.Value; bonus.Name = SalesService.Clip($"Buy {buy}, get {bonus.GetQty} free, {called}", 80);
        }
    }

    private static long Least(long? asked, long now) => asked is { } q ? q is >= 0 and <= 1_000_000_000 ? q : throw new Refuse("field.quantity", "The quantity for a price level is not sensible.") : now;

    public static void SetPrice(Db db, Current me, TimeProvider clock, Variant v, long price, int level = 1)
    {
        switch (level) { case 2: v.Price2 = price; break; case 3: v.Price3 = price; break; case 4: v.Price4 = price; break; default: v.Price = price; break; }
        db.PriceChanges.Add(new PriceChange { VariantId = v.Id, Level = level, Price = price, At = clock.GetUtcNow().UtcDateTime, UserId = me.User?.Id });
    }

    /// <summary>The first free SKU for an item that came without one: three letters of its name and a number.</summary>
    private static async Task<string> NextSku(Db db, Product p)
    {
        var letters = new string([.. p.Name.ToUpperInvariant().Where(char.IsAsciiLetter).Take(3)]).PadRight(3, 'X');
        var taken = (await db.Variants.Where(v => v.Sku.StartsWith(letters + "-")).Select(v => v.Sku).ToListAsync()).ToHashSet();
        for (var n = 1; ; n++)
        {
            var sku = $"{letters}-{n:000}";
            if (!taken.Contains(sku) && p.Variants.All(v => v.Sku != sku)) return sku;
        }
    }

    private static void Fill(Category c, CategoryBody b)
    {
        c.Name = Common.Text(b.Name, "The department name", 60);
        c.Colour = System.Text.RegularExpressions.Regex.IsMatch(b.Colour ?? "", "^#[0-9a-fA-F]{6}$") ? b.Colour! : "#3f6f8f";
    }

    private static async Task Fill(Promotion p, PromotionBody b, Db db)
    {
        p.Name = Common.Text(b.Name, "The offer name", 80);
        if (b.Kind is not ("percent" or "amount" or "price" or "bxgy" or "spend")) throw new Refuse("offer.kind", "Choose what kind of offer this is.");
        if (b.Scope is not ("all" or "category" or "variant")) throw new Refuse("offer.scope", "Choose what the offer applies to.");
        if (b.Scope == "category" && !await db.Categories.AnyAsync(c => c.Id == b.ScopeId)) throw new Refuse("offer.scope", "Choose a department.");
        if (b.Scope == "variant" && !await db.Variants.AnyAsync(v => v.Id == b.ScopeId)) throw new Refuse("offer.scope", "Choose a product.");
        if (b.PercentBp is < 0 or > 10000) throw new Refuse("offer.percent", "A percentage is between 0 and 100.");
        if (b.Kind == "percent" && b.PercentBp == 0 || b.Kind is "amount" or "price" && b.Amount <= 0 || b.Kind == "spend" && b.PercentBp == 0 && b.Amount <= 0) throw new Refuse("offer.value", "Say how much the offer takes off.");
        if (b.Kind == "bxgy" && (b.BuyQty is < 1 or > 100 || b.GetQty is < 1 or > 100)) throw new Refuse("offer.bxgy", "Say how many to buy and how many are free.");
        if (b.FromDate > b.ToDate) throw new Refuse("offer.dates", "The last day is before the first day.");
        if ((b.Days & 127) == 0) throw new Refuse("offer.days", "Choose at least one day of the week.");
        p.Kind = b.Kind; p.Scope = b.Kind == "spend" ? "all" : b.Scope; p.ScopeId = p.Scope == "all" ? null : b.ScopeId;
        p.PercentBp = b.Kind is "percent" or "spend" ? b.PercentBp : 0;
        p.Amount = b.Kind is "amount" or "price" or "spend" ? Common.Amount(b.Amount, "The amount off") : 0;
        p.BuyQty = b.Kind == "bxgy" ? b.BuyQty : 0; p.GetQty = b.Kind == "bxgy" ? b.GetQty : 0;
        p.MinSpend = b.Kind == "spend" ? Common.Amount(b.MinSpend, "The minimum spend") : 0;
        p.Coupon = Common.Text(b.Coupon, "The coupon code", 40, required: false) is { Length: > 0 } c ? c.ToUpperInvariant() : null;
        p.FromDate = b.FromDate; p.ToDate = b.ToDate; p.Days = b.Days & 127; p.StoreId = b.StoreId; p.Active = b.Active;
    }
}
