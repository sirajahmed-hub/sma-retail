using System.Globalization;
using System.Text;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

/// <summary>Type is "text", "money", "qty", "count", "percent", "date" or "time".</summary>
public record Column(string Name, string Type, bool Sum = false);
public record Report(string Title, string Note, Column[] Columns, List<object?[]> Rows);

public static class ReportEndpoints
{
    private static readonly (string Key, string Title, string Help, string Perm)[] Known =
    [
        ("daily", "Sales by day", "Sales, returns, tax and net sales for each day.", Perm.Reports),
        ("products", "Sales by product", "What sold, how many and for how much.", Perm.Reports),
        ("categories", "Sales by department", "Which parts of the shop earn the most.", Perm.Reports),
        ("cashiers", "Sales by cashier", "Sales, returns, voids and discounts for each person.", Perm.Reports),
        ("payments", "Payment methods", "Cash, card, wallet, credit and points.", Perm.Reports),
        ("log", "Itemized sales log", "Every line of every sale, with who sold it and how it was paid.", Perm.Reports),
        ("totals", "POS totals", "What each shift took: cash, every card, tax, money in and out.", Perm.Reports),
        ("staff", "Staff hours and commissions", "Hours worked, sales and commission for each person.", Perm.Reports),
        ("hours", "Sales by hour", "When the shop is busy.", Perm.Reports),
        ("tax", "Sales tax", "Taxable sales and tax for each rate.", Perm.Reports),
        ("shifts", "Cash drawer", "Expected and counted cash for each shift.", Perm.Reports),
        ("stock", "Stock value", "What is on the shelf today, at cost.", Perm.Cost),
        ("slow", "Slow movers", "In stock but not sold in this period.", Perm.Reports),
        ("fifo", "Old and new stock (FIFO)", "Which pieces were sold and which are left, oldest first, with expiry dates.", Perm.Reports),
        ("shrinkage", "Stock lost and found", "Adjustments and count differences.", Perm.Reports),
        ("profit", "Profit", "Net sales, less the cost of goods and expenses.", Perm.Cost),
        ("export", "For the accountant", "One line per day: sales, tax, payments, purchases and expenses.", Perm.Cost),
    ];

    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/reports", (Current me) => Known.Where(r => me.Can(r.Perm)).Select(r => new { r.Key, r.Title, r.Help })).Needs(Perm.Reports, Perm.Cost);

        api.MapGet("/reports/{key}", async (string key, DateOnly from, DateOnly to, Guid? storeId, string? format, Db db, Current me, Audit audit, SalesService sales, TimeProvider clock) =>
        {
            var known = Known.FirstOrDefault(r => r.Key == key);
            if (known.Key is null) throw Refuse.NotFound("That report");
            me.Need(known.Perm);
            if (to < from || to.DayNumber - from.DayNumber > 800) throw new Refuse("report.dates", "Choose up to two years.");
            var store = me.StoreFilter(storeId);
            var report = await Build(key, known.Title, from, to, store, db, me, sales, clock.GetUtcNow().UtcDateTime);
            if (format != "csv") return Results.Ok(report);
            await audit.Write("report.exported", known.Title, $"{from:yyyy-MM-dd} to {to:yyyy-MM-dd}", store);
            return Results.File(Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(Csv(report))).ToArray(), "text/csv", $"{key}-{from:yyyyMMdd}-{to:yyyyMMdd}.csv");
        }).Needs(Perm.Reports, Perm.Cost);

        api.MapGet("/dashboard", async (Guid? storeId, Db db, Current me, TimeProvider clock, SettingsStore settings) =>
        {
            var store = me.StoreFilter(storeId);
            var now = clock.GetUtcNow().UtcDateTime;
            var clockStore = await db.Stores.AsNoTracking().Where(s => store == null || s.Id == store).OrderBy(s => s.Code).FirstAsync();
            var today = clockStore.DateAt(now);
            var first = today.AddDays(-27);
            var days = await db.Sales.AsNoTracking().Where(s => !s.Voided && s.BusinessDate >= first && s.BusinessDate <= today && (store == null || s.StoreId == store))
                .GroupBy(s => s.BusinessDate).Select(g => new { Date = g.Key, Total = g.Sum(s => s.Total + s.Rounding), Tax = g.Sum(s => s.Tax), Cost = g.Sum(s => s.Cost), Count = g.Count(s => s.Kind == "sale") }).ToListAsync();
            var byDay = days.ToDictionary(d => d.Date);
            var seesReports = me.Can(Perm.Reports) || me.Can(Perm.Cost);
            var week = today.AddDays(-6);
            var silent = now.AddHours(-await settings.Number("till.silentHours"));
            var soon = today.AddDays(30);
            var limits = await settings.Limits();
            return new
            {
                Today = today, seesReports,
                // Only until the first sale: what a new shop still has to do.
                Start = me.Can(Perm.Settings) && !await db.Sales.AnyAsync()
                    ? new { Products = await db.Products.AnyAsync(), Stock = await db.StockMoves.AnyAsync(), Staff = await db.Users.CountAsync() > 1, Till = await db.Tills.AnyAsync(t => t.TokenHash != null) } : null,
                // Someone who may not see sales gets the state of the stock instead.
                Work = !seesReports && (me.Can(Perm.Stock) || me.Can(Perm.Purchasing)) ? await StockWork(db, me, store, limits) : null,
                Days = !seesReports ? null : Enumerable.Range(0, 28).Select(i => first.AddDays(i)).Select(d => byDay.TryGetValue(d, out var x)
                    ? new { Date = d, x.Total, x.Count, Profit = me.Can(Perm.Cost) ? x.Total - x.Tax - x.Cost : (long?)null } : new { Date = d, Total = 0L, Count = 0, Profit = me.Can(Perm.Cost) ? 0L : (long?)null }),
                Top = !seesReports ? null : await (from l in db.SaleLines join s in db.Sales on l.SaleId equals s.Id where !s.Voided && s.BusinessDate >= week && (store == null || s.StoreId == store)
                                                   group l by l.Description into g orderby g.Sum(x => x.Total) descending select new { Name = g.Key, Qty = g.Sum(x => x.Qty), Total = g.Sum(x => x.Total) }).Take(6).ToListAsync(),
                Payments = !seesReports ? null : await (from p in db.Payments join s in db.Sales on p.SaleId equals s.Id where !s.Voided && s.BusinessDate >= week && (store == null || s.StoreId == store)
                                                        group p by p.Method into g select new { Method = g.Key, Amount = g.Sum(x => x.Amount) }).ToListAsync(),
                Flagged = await db.Sales.CountAsync(s => s.Flags != "" && s.ReviewedAt == null && (store == null || s.StoreId == store)),
                Refused = await db.Audit.CountAsync(a => a.Action == "till.refused" && a.At > now.AddDays(-7) && (store == null || a.StoreId == store)),
                LowStock = await LevelRow.Low(db, store, limits).CountAsync(),
                Expiring = await db.Batches.CountAsync(b => b.Remaining > 0 && b.Expires <= soon && (store == null || b.StoreId == store)),
                DoorAlerts = await db.RfidAlerts.CountAsync(a => a.ClearedAt == null && (store == null || a.StoreId == store)),
                OwedToUs = me.Can(Perm.Money) ? await db.Customers.SumAsync(c => c.Balance) : (long?)null,
                WeOwe = me.Can(Perm.Money) ? await db.SupplierEntries.SumAsync(e => e.Amount) : (long?)null,
                Tills = await db.Tills.AsNoTracking().Where(t => !t.Retired && (store == null || t.StoreId == store)).OrderBy(t => t.Name).Select(t => new
                { t.Id, t.Name, Store = db.Stores.Where(s => s.Id == t.StoreId).Select(s => s.Name).FirstOrDefault(), t.LastSeenAt, Enrolled = t.TokenHash != null, Silent = t.TokenHash != null && (t.LastSeenAt == null || t.LastSeenAt < silent), Open = db.Shifts.Any(s => s.TillId == t.Id && s.ClosedAt == null) }).ToListAsync(),
            };
        }).Needs();
    }

    private static async Task<object> StockWork(Db db, Current me, Guid? store, Limits limits)
    {
        bool stock = me.Can(Perm.Stock), buying = me.Can(Perm.Purchasing);
        var levels = from l in db.StockLevels.AsNoTracking() join v in db.Variants on l.VariantId equals v.Id join s in db.Stores on l.StoreId equals s.Id
                     where v.Active && v.Product!.Active && s.Active && (store == null || l.StoreId == store) select l;
        var low = LevelRow.Low(db, store, limits).OrderBy(x => x.OnHand - x.ReorderPoint).ThenBy(x => x.Sku).Select(x => new { Id = x.VariantId, x.StoreId, x.Store, x.Name, x.Label, x.Sku, x.Unit, x.OnHand, x.ReorderPoint });
        return new
        {
            InStock = await levels.CountAsync(l => l.OnHand > 0),
            Out = await levels.CountAsync(l => l.OnHand <= 0),
            Tags = me.Can(Perm.Rfid) ? await db.RfidTags.CountAsync(t => t.Status == "in-stock" && (store == null || t.StoreId == store)) : (int?)null,
            Low = await low.Take(8).ToListAsync(),
            Orders = !buying ? null : await db.PurchaseOrders.AsNoTracking().Where(o => (o.Status == "ordered" || o.Status == "part-received") && (store == null || o.StoreId == store))
                .OrderBy(o => o.Expected == null).ThenBy(o => o.Expected).ThenBy(o => o.Number).Take(6)
                .Select(o => new { o.Id, o.Number, o.Status, o.Expected, Supplier = db.Suppliers.Where(s => s.Id == o.SupplierId).Select(s => s.Name).FirstOrDefault(), Items = o.Lines.Count(l => l.Received < l.Qty) }).ToListAsync(),
            Transfers = !stock ? null : await db.Transfers.AsNoTracking().Where(t => t.Status == "sent" && (store == null || t.ToStoreId == store)).OrderBy(t => t.SentAt).Take(6)
                .Select(t => new { t.Id, t.Number, t.SentAt, From = db.Stores.Where(s => s.Id == t.FromStoreId).Select(s => s.Name).FirstOrDefault(), Items = t.Lines.Count }).ToListAsync(),
            Counts = !stock ? null : await db.StockCounts.AsNoTracking().Where(c => c.Status == "open" && (store == null || c.StoreId == store)).OrderBy(c => c.StartedAt).Take(6).Select(c => new { c.Id, c.Name, c.StartedAt }).ToListAsync(),
            // Sales are left out, or they would push everything else off the list.
            Moves = !stock ? null : await (from m in db.StockMoves.AsNoTracking() join v in db.Variants on m.VariantId equals v.Id
                                           where m.Kind != "sale" && (store == null || m.StoreId == store) orderby m.At descending, m.Id descending
                                           select new { m.Id, m.At, m.Kind, m.Qty, m.Note, v.Product!.Name, v.Label, By = db.Users.Where(u => u.Id == m.UserId).Select(u => u.FullName).FirstOrDefault() }).Take(8).ToListAsync(),
        };
    }

    private static async Task<Report> Build(string key, string title, DateOnly from, DateOnly to, Guid? store, Db db, Current me, SalesService service, DateTime now)
    {
        var cost = me.Can(Perm.Cost);
        var sales = db.Sales.AsNoTracking().Where(s => !s.Voided && s.BusinessDate >= from && s.BusinessDate <= to && (store == null || s.StoreId == store));
        var lines = from l in db.SaleLines.AsNoTracking() join s in sales on l.SaleId equals s.Id select l;
        var rows = new List<object?[]>();
        switch (key)
        {
            case "daily":
            {
                var d = await sales.GroupBy(s => s.BusinessDate).Select(g => new { g.Key, Count = g.Count(s => s.Kind == "sale"), Sold = g.Where(s => s.Kind == "sale").Sum(s => s.Total), Back = g.Where(s => s.Kind == "return").Sum(s => s.Total), Tax = g.Sum(s => s.Tax), Disc = g.Sum(s => s.Discount) }).OrderBy(x => x.Key).ToListAsync();
                rows.AddRange(d.Select(x => new object?[] { x.Key, x.Count, x.Sold, x.Back, x.Disc, x.Tax, x.Sold + x.Back - x.Tax }));
                return new(title, "Voided sales are left out. Net sales is after returns, discounts and tax.", [new("Date", "date"), new("Sales", "count", true), new("Sold", "money", true), new("Returned", "money", true), new("Discounts", "money", true), new("Tax", "money", true), new("Net sales", "money", true)], rows);
            }
            case "products":
            {
                var d = await lines.GroupBy(l => new { l.VariantId, l.Description }).Select(g => new { g.Key.VariantId, g.Key.Description, Qty = g.Sum(l => l.Qty), Disc = g.Sum(l => l.Discount), Total = g.Sum(l => l.Total), Tax = g.Sum(l => l.Tax), Cost = g.Sum(l => l.Cost) }).OrderByDescending(x => x.Total).Take(2000).ToListAsync();
                var skus = await db.Variants.Select(v => new { v.Id, v.Sku }).ToDictionaryAsync(v => v.Id, v => v.Sku);
                rows.AddRange(d.Select(x => Cut<object?>(cost, [x.Description, skus.GetValueOrDefault(x.VariantId), x.Qty, x.Disc, x.Total - x.Tax, x.Total - x.Tax - x.Cost, Margin(x.Total - x.Tax, x.Cost)], 2)));
                return new(title, "After returns.", Cut<Column>(cost, [new("Product", "text"), new("Code", "text"), new("Quantity", "qty"), new("Discounts", "money", true), new("Net sales", "money", true), new("Profit", "money", true), new("Margin", "percent")], 2), rows);
            }
            case "categories":
            {
                var d = await (from l in lines join v in db.Variants on l.VariantId equals v.Id join c in db.Categories on v.Product!.CategoryId equals c.Id group l by c.Name into g
                               select new { g.Key, Qty = g.Sum(l => l.Qty), Total = g.Sum(l => l.Total), Tax = g.Sum(l => l.Tax), Cost = g.Sum(l => l.Cost) }).OrderByDescending(x => x.Total).ToListAsync();
                rows.AddRange(d.Select(x => Cut<object?>(cost, [x.Key, x.Qty, x.Total - x.Tax, x.Total - x.Tax - x.Cost, Margin(x.Total - x.Tax, x.Cost)], 2)));
                return new(title, "After returns.", Cut<Column>(cost, [new("Department", "text"), new("Quantity", "qty", true), new("Net sales", "money", true), new("Profit", "money", true), new("Margin", "percent")], 2), rows);
            }
            case "cashiers":
            {
                var all = db.Sales.AsNoTracking().Where(s => s.BusinessDate >= from && s.BusinessDate <= to && (store == null || s.StoreId == store));
                var d = await all.GroupBy(s => s.UserId).Select(g => new
                {
                    g.Key, Count = g.Count(s => s.Kind == "sale" && !s.Voided), Sold = g.Where(s => s.Kind == "sale" && !s.Voided).Sum(s => s.Total), Back = g.Where(s => s.Kind == "return").Sum(s => s.Total),
                    Disc = g.Where(s => !s.Voided).Sum(s => s.Discount), Voids = g.Count(s => s.Voided), Flagged = g.Count(s => s.Flags != ""),
                }).ToListAsync();
                var names = await db.Users.ToDictionaryAsync(u => u.Id, u => u.FullName);
                rows.AddRange(d.OrderByDescending(x => x.Sold).Select(x => new object?[] { names.GetValueOrDefault(x.Key), x.Count, x.Sold, x.Count == 0 ? 0 : x.Sold / x.Count, x.Back, x.Disc, x.Voids, x.Flagged }));
                return new(title, "Flagged means the sale was marked for review.", [new("Cashier", "text"), new("Sales", "count", true), new("Sold", "money", true), new("Average sale", "money"), new("Returned", "money", true), new("Discounts", "money", true), new("Voids", "count", true), new("Flagged", "count", true)], rows);
            }
            case "payments":
            {
                var d = await (from p in db.Payments join s in sales on p.SaleId equals s.Id group p by p.Method into g select new { g.Key, In = g.Where(p => p.Amount > 0).Sum(p => p.Amount), Out = g.Where(p => p.Amount < 0).Sum(p => p.Amount), Count = g.Count() }).OrderByDescending(x => x.In).ToListAsync();
                rows.AddRange(d.Select(x => new object?[] { MethodName(x.Key), x.Count, x.In, x.Out, x.In + x.Out }));
                return new(title, "", [new("Method", "text"), new("Payments", "count", true), new("Taken", "money", true), new("Refunded", "money", true), new("Net", "money", true)], rows);
            }
            case "log":
            {
                var stores = await db.Stores.AsNoTracking().ToDictionaryAsync(s => s.Id);
                var number = await db.TaxRates.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Number);
                var everything = db.Sales.AsNoTracking().Where(s => s.BusinessDate >= from && s.BusinessDate <= to && (store == null || s.StoreId == store));
                var d = await (from s in everything join l in db.SaleLines on s.Id equals l.SaleId join v in db.Variants on l.VariantId equals v.Id
                               orderby s.SoldAt descending, s.Id, l.LineNo
                               select new { s.StoreId, s.BusinessDate, s.SoldAt, s.ReceiptNo, s.Kind, s.Voided, l.Description, v.Sku, l.Qty, l.UnitPrice, l.Discount, l.Total, l.Cost, l.Tax, v.Product!.TaxRateId,
                                   Dept = db.Categories.Where(c => c.Id == v.Product.CategoryId).Select(c => c.Name).FirstOrDefault(), Staff = db.Users.Where(u => u.Id == s.UserId).Select(u => u.FullName).FirstOrDefault(),
                                   Paid = s.Payments.Select(p => p.Card != "" ? p.Card : p.Method).ToList(), Client = db.Customers.Where(c => c.Id == s.CustomerId).Select(c => c.Name).FirstOrDefault(), No = db.Customers.Where(c => c.Id == s.CustomerId).Select(c => (long?)c.Number).FirstOrDefault() })
                    .Take(5000).AsSplitQuery().ToListAsync();
                rows.AddRange(d.Select(x => Cut<object?>(cost, [x.BusinessDate, stores[x.StoreId].TimeAt(x.SoldAt), x.Staff, x.ReceiptNo, x.Sku, x.Description, x.Qty, x.UnitPrice, x.Discount, x.Total, string.Join(", ", x.Paid.Distinct().Select(MethodName)),
                    x.Voided ? "Void" : x.Kind == "return" ? "Return" : "Sale", x.Dept, number[x.TaxRateId] == 2 ? 0L : x.Tax, number[x.TaxRateId] == 2 ? x.Tax : 0L, x.Client, x.No?.ToString(), x.Cost], 1)));
                return new(title, "Newest first, at most 5,000 lines. Voided sales are listed too.", Cut<Column>(cost, [new("Date", "date"), new("Time", "text"), new("Staff", "text"), new("Invoice", "text"), new("SKU", "text"), new("Description", "text"), new("Quantity", "qty"), new("Price", "money"), new("Discount", "money"), new("Total", "money"),
                    new("Paid by", "text"), new("Status", "text"), new("Department", "text"), new("Tax 1", "money"), new("Tax 2", "money"), new("Client", "text"), new("Client no.", "text"), new("Cost", "money")], 1), rows);
            }
            case "totals":
            {
                var stores = await db.Stores.AsNoTracking().ToDictionaryAsync(s => s.Id);
                var tills = await db.Tills.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Name);
                var d = await sales.Where(s => s.ShiftId != null).GroupBy(s => s.ShiftId!.Value).Select(g => new { g.Key, Count = g.Count(s => s.Kind == "sale"), Sold = g.Where(s => s.Kind == "sale").Sum(s => s.Total), Back = g.Where(s => s.Kind == "return").Sum(s => s.Total), Total = g.Sum(s => s.Total + s.Rounding), Cost = g.Sum(s => s.Cost) }).ToDictionaryAsync(x => x.Key);
                var paid = (await (from p in db.Payments join s in sales on p.SaleId equals s.Id group p by new { s.ShiftId, p.Method, p.Card } into g select new { g.Key, Amount = g.Sum(p => p.Amount) }).ToListAsync()).ToLookup(x => x.Key.ShiftId);
                var tax = (await (from l in db.SaleLines join s in sales on l.SaleId equals s.Id join v in db.Variants on l.VariantId equals v.Id join t in db.TaxRates on v.Product!.TaxRateId equals t.Id
                                  group l by new { s.ShiftId, t.Number } into g select new { g.Key.ShiftId, g.Key.Number, Tax = g.Sum(l => l.Tax), Free = g.Where(l => l.Tax == 0).Sum(l => l.Total) }).ToListAsync()).ToLookup(x => x.ShiftId);
                var ids = d.Keys.ToList();
                var moved = (await db.CashMoves.AsNoTracking().Where(m => ids.Contains(m.ShiftId)).GroupBy(m => m.ShiftId).Select(g => new { g.Key, In = g.Where(m => m.Amount > 0).Sum(m => m.Amount), Out = g.Where(m => m.Amount < 0).Sum(m => m.Amount) }).ToListAsync()).ToDictionary(x => x.Key);
                foreach (var s in await db.Shifts.AsNoTracking().Where(s => ids.Contains(s.Id)).OrderByDescending(s => s.OpenedAt).ToListAsync())
                {
                    var x = d[s.Id];
                    long By(string method, params string[] cards) => paid[s.Id].Where(p => p.Key.Method == method && (cards.Length == 0 || cards.Contains(p.Key.Card))).Sum(p => p.Amount);
                    var m = moved.GetValueOrDefault(s.Id);
                    rows.Add(Cut<object?>(cost, [stores[s.StoreId].DateAt(s.OpenedAt), stores[s.StoreId].TimeAt(s.OpenedAt), tills[s.TillId], x.Count, x.Count == 0 ? 0L : x.Sold / x.Count, By("cash"), By("card", "visa"), By("card", "mastercard"), By("card", "amex"), By("card", "discover"), By("card", "store"), By("card", "other", ""),
                        By("cheque"), By("wallet"), By("account"), By("points"), x.Total, tax[s.Id].Where(t => t.Number != 2).Sum(t => t.Tax), tax[s.Id].Where(t => t.Number == 2).Sum(t => t.Tax), tax[s.Id].Sum(t => t.Free), x.Back, m?.In ?? 0L, m?.Out ?? 0L, x.Cost], 1));
                }
                Column Sum(string name) => new(name, "money", true);
                return new(title, "One row for each shift. Returns are already taken off the amounts.", Cut<Column>(cost, [new("Date", "date"), new("Opened", "text"), new("Till", "text"), new("Customers", "count", true), new("Average sale", "money"), Sum("Cash"), Sum("Visa"), Sum("Mastercard"), Sum("Amex"), Sum("Discover"), Sum("Store card"), Sum("Other card"),
                    Sum("Cheque"), Sum("Mobile wallet"), Sum("On account"), Sum("Points"), Sum("Total"), Sum("Tax 1"), Sum("Tax 2"), Sum("Sales without tax"), Sum("Returned"), Sum("Paid in"), Sum("Paid out"), Sum("Cost of goods")], 1), rows);
            }
            case "staff":
            {
                var stores = await db.Stores.AsNoTracking().ToDictionaryAsync(s => s.Id);
                var start = from.AddDays(-1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc); var end = to.AddDays(2).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
                var worked = (await db.TimeEntries.AsNoTracking().Where(t => t.InAt >= start && (t.InAt < end) && t.OutAt != null && (store == null || t.StoreId == store)).ToListAsync())
                    .Where(t => stores[t.StoreId].DateAt(t.InAt) is var d && d >= from && d <= to).GroupBy(t => t.UserId).ToDictionary(g => g.Key, g => (long)Math.Round(g.Sum(t => (t.OutAt!.Value - t.InAt).TotalHours) * 1000));
                var earned = await (from l in db.SaleLines.AsNoTracking() join s in sales on l.SaleId equals s.Id group l by s.UserId into g select new { g.Key, Sold = g.Sum(l => l.Total - l.Tax), Commission = g.Sum(l => l.Commission) }).ToDictionaryAsync(x => x.Key);
                foreach (var u in await db.Users.AsNoTracking().OrderBy(u => u.FullName).ToListAsync())
                    if (worked.ContainsKey(u.Id) || earned.ContainsKey(u.Id)) rows.Add([u.FullName, u.StaffCode, worked.GetValueOrDefault(u.Id), earned.GetValueOrDefault(u.Id)?.Sold ?? 0, earned.GetValueOrDefault(u.Id)?.Commission ?? 0]);
                return new(title, "Hours come from Clock in and out. Commission is set for each item, and returns take it back.", [new("Name", "text"), new("Staff code", "text"), new("Hours", "qty", true), new("Net sales", "money", true), new("Commission", "money", true)], rows);
            }
            case "hours":
            {
                var stores = await db.Stores.AsNoTracking().ToDictionaryAsync(s => s.Id);
                var d = await sales.Where(s => s.Kind == "sale").Select(s => new { s.StoreId, s.SoldAt, s.Total }).ToListAsync();
                rows.AddRange(d.GroupBy(s => stores[s.StoreId].HourAt(s.SoldAt)).OrderBy(g => g.Key).Select(g => new object?[] { $"{g.Key:00}:00", g.Count(), g.Sum(s => s.Total), g.Sum(s => s.Total) / g.Count() }));
                return new(title, "Store time.", [new("Hour", "text"), new("Sales", "count", true), new("Sold", "money", true), new("Average sale", "money")], rows);
            }
            case "tax":
            {
                var d = await lines.GroupBy(l => l.TaxBp).Select(g => new { g.Key, Net = g.Sum(l => l.Total - l.Tax), Tax = g.Sum(l => l.Tax) }).OrderBy(x => x.Key).ToListAsync();
                rows.AddRange(d.Select(x => new object?[] { x.Key, x.Net, x.Tax, x.Net + x.Tax }));
                return new(title, "After returns, at the rate charged on the day.", [new("Rate", "percent"), new("Taxable sales", "money", true), new("Tax", "money", true), new("Total", "money", true)], rows);
            }
            case "shifts":
            {
                var all = await db.Shifts.AsNoTracking().Where(s => store == null || s.StoreId == store).OrderByDescending(s => s.OpenedAt).Take(2000).ToListAsync();
                var stores = await db.Stores.AsNoTracking().ToDictionaryAsync(s => s.Id);
                var tills = await db.Tills.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Name);
                var names = await db.Users.AsNoTracking().ToDictionaryAsync(u => u.Id, u => u.FullName);
                foreach (var s in all.Where(s => stores[s.StoreId].DateAt(s.OpenedAt) is var d && d >= from && d <= to).Take(400))
                {
                    var expected = await service.ExpectedCash(s);
                    rows.Add([stores[s.StoreId].DateAt(s.OpenedAt), tills[s.TillId], names.GetValueOrDefault(s.OpenedBy), s.OpeningCash, expected, s.CountedCash, s.CountedCash - expected, s.ClosedAt is null ? "Open" : s.Note]);
                }
                return new(title, "A minus in the last column means cash was short.", [new("Date", "date"), new("Till", "text"), new("Opened by", "text"), new("Opening cash", "money"), new("Expected", "money"), new("Counted", "money"), new("Difference", "money", true), new("Note", "text")], rows);
            }
            case "stock":
            {
                var d = await (from l in db.StockLevels.AsNoTracking() join v in db.Variants on l.VariantId equals v.Id join s in db.Stores on l.StoreId equals s.Id where l.OnHand != 0 && (store == null || l.StoreId == store)
                               orderby v.Product!.Name, v.Sku select new { v.Product!.Name, v.Label, v.Sku, Store = s.Name, l.OnHand, l.AvgCost, v.Price }).ToListAsync();
                rows.AddRange(d.Select(x => new object?[] { x.Label == "" ? x.Name : $"{x.Name}, {x.Label}", x.Sku, x.Store, x.OnHand, x.AvgCost, StockService.Value(x.OnHand, x.AvgCost), StockService.Value(x.OnHand, x.Price) }));
                return new(title, "As it stands now, whatever dates are chosen.", [new("Product", "text"), new("Code", "text"), new("Store", "text"), new("In stock", "qty"), new("Average cost", "money"), new("Value at cost", "money", true), new("Value at price", "money", true)], rows);
            }
            case "slow":
            {
                var sold = await lines.Select(l => l.VariantId).Distinct().ToListAsync();
                var last = await db.StockMoves.AsNoTracking().Where(m => m.Kind == "sale" && (store == null || m.StoreId == store)).GroupBy(m => m.VariantId).Select(g => new { g.Key, At = g.Max(m => m.At) }).ToDictionaryAsync(x => x.Key, x => x.At);
                var d = await (from l in db.StockLevels.AsNoTracking() join v in db.Variants on l.VariantId equals v.Id where l.OnHand > 0 && v.Active && (store == null || l.StoreId == store) && !sold.Contains(v.Id)
                               group l by new { v.Id, v.Product!.Name, v.Label, v.Sku, v.Price } into g select new { g.Key, Qty = g.Sum(l => l.OnHand) }).ToListAsync();
                rows.AddRange(d.OrderByDescending(x => x.Qty * x.Key.Price).Select(x => new object?[] { x.Key.Label == "" ? x.Key.Name : $"{x.Key.Name}, {x.Key.Label}", x.Key.Sku, x.Qty, StockService.Value(x.Qty, x.Key.Price), last.TryGetValue(x.Key.Id, out var at) ? DateOnly.FromDateTime(at) : null }));
                return new(title, "Items with stock that did not sell between these dates.", [new("Product", "text"), new("Code", "text"), new("In stock", "qty"), new("Value at price", "money", true), new("Last sold", "date")], rows);
            }
            case "fifo":
            {
                var lots = await Fifo.Lots(db, store, from, to, now);
                var ids = lots.Select(l => l.VariantId).Distinct().ToList();
                var items = await db.Variants.AsNoTracking().Include(v => v.Product).Where(v => ids.Contains(v.Id)).ToDictionaryAsync(v => v.Id, v => (Name: SalesService.Describe(v), v.Sku));
                var names = await db.Stores.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Name);
                rows.AddRange(lots.Select(l => new object?[] { items[l.VariantId].Name, items[l.VariantId].Sku, names[l.StoreId], l.CameIn, l.Expires, l.Sold, l.Left, Fifo.Say(l) }));
                return new(title, "First in, first out. Each line is the stock of one item that came in on the same day. Sold is between these dates, Left is now. The EPC tells which piece was sold, so read it at the till.",
                    [new("Product", "text"), new("Code", "text"), new("Store", "text"), new("Came in", "date"), new("Expires", "date"), new("Sold", "qty", true), new("Left", "qty", true), new("What to do", "text")], rows);
            }
            case "shrinkage":
            {
                var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc); var end = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
                var d = await (from m in db.StockMoves.AsNoTracking() join v in db.Variants on m.VariantId equals v.Id where (m.Kind == "adjust" || m.Kind == "count") && m.At >= start && m.At < end && (store == null || m.StoreId == store) orderby m.At descending
                               select new { m.At, v.Product!.Name, v.Label, m.Kind, m.Qty, m.UnitCost, m.Note, By = db.Users.Where(u => u.Id == m.UserId).Select(u => u.FullName).FirstOrDefault() }).Take(2000).ToListAsync();
                rows.AddRange(d.Select(x => Cut<object?>(cost, [DateOnly.FromDateTime(x.At), x.Label == "" ? x.Name : $"{x.Name}, {x.Label}", x.Kind == "count" ? "Count" : "Adjustment", x.Qty, x.Note, x.By, StockService.Value(x.Qty, x.UnitCost)], 1)));
                return new(title, "", Cut<Column>(cost, [new("Date", "date"), new("Product", "text"), new("Type", "text"), new("Quantity", "qty"), new("Reason", "text"), new("By", "text"), new("Value at cost", "money", true)], 1), rows);
            }
            case "profit":
            {
                var t = await sales.GroupBy(_ => 1).Select(g => new { Net = g.Sum(s => s.Total - s.Tax), Cost = g.Sum(s => s.Cost), Rounding = g.Sum(s => s.Rounding) }).SingleOrDefaultAsync();
                long net = t?.Net ?? 0, goods = t?.Cost ?? 0, rounding = t?.Rounding ?? 0;
                var spent = await db.MoneyEntries.AsNoTracking().Where(e => (e.Kind == "expense" || e.Kind == "reversal") && e.Date >= from && e.Date <= to && (store == null || e.StoreId == store)).GroupBy(e => e.Category).Select(g => new { g.Key, Amount = g.Sum(e => e.Amount) }).OrderBy(x => x.Amount).ToListAsync();
                rows.Add(["Net sales (after returns, discounts and tax)", net]);
                rows.Add(["Cost of goods sold", -goods]);
                rows.Add(["Gross profit", net - goods]);
                if (rounding != 0) rows.Add(["Cash rounding", rounding]);
                rows.AddRange(spent.Where(x => x.Amount != 0).Select(x => new object?[] { "Expense: " + x.Key, x.Amount }));
                rows.Add(["Profit", net - goods + rounding + spent.Sum(x => x.Amount)]);
                return new(title, "Uses the cost of each item on the day it was sold. Not a full set of accounts: no depreciation, loans or income tax.", [new("", "text"), new("Amount", "money")], rows);
            }
            default:
            {
                var s = await sales.GroupBy(s => s.BusinessDate).Select(g => new { g.Key, Net = g.Sum(s => s.Total - s.Tax), Tax = g.Sum(s => s.Tax), Rounding = g.Sum(s => s.Rounding), Cost = g.Sum(s => s.Cost) }).ToDictionaryAsync(x => x.Key);
                var p = (await (from x in db.Payments join y in sales on x.SaleId equals y.Id group x by new { y.BusinessDate, x.Method } into g select new { g.Key.BusinessDate, g.Key.Method, Amount = g.Sum(x => x.Amount) }).ToListAsync()).ToDictionary(x => (x.BusinessDate, x.Method), x => x.Amount);
                var b = await db.SupplierEntries.Where(e => e.Kind == "bill" && e.Date >= from && e.Date <= to && (store == null || e.StoreId == store)).GroupBy(e => e.Date).Select(g => new { g.Key, A = g.Sum(e => e.Amount) }).ToDictionaryAsync(x => x.Key, x => x.A);
                var e = await db.MoneyEntries.Where(e => (e.Kind == "expense" || e.Kind == "reversal") && e.Date >= from && e.Date <= to && (store == null || e.StoreId == store)).GroupBy(e => e.Date).Select(g => new { g.Key, A = g.Sum(e => e.Amount) }).ToDictionaryAsync(x => x.Key, x => x.A);
                for (var d = from; d <= to; d = d.AddDays(1))
                {
                    if (!s.ContainsKey(d) && !b.ContainsKey(d) && !e.ContainsKey(d)) continue;
                    var x = s.GetValueOrDefault(d);
                    long Paid(string m) => p.GetValueOrDefault((d, m));
                    rows.Add([d, x?.Net ?? 0, x?.Tax ?? 0, x?.Rounding ?? 0, Paid("cash"), Paid("card"), Paid("wallet"), Paid("cheque"), Paid("account"), Paid("points"), x?.Cost ?? 0, b.GetValueOrDefault(d), -e.GetValueOrDefault(d)]);
                }
                return new(title, "Net sales + tax + rounding equals the six payment columns added together.", [new("Date", "date"), new("Net sales", "money", true), new("Sales tax", "money", true), new("Rounding", "money", true), new("Cash", "money", true), new("Card", "money", true), new("Wallet", "money", true), new("Cheque", "money", true), new("On credit", "money", true), new("Points", "money", true), new("Cost of goods", "money", true), new("Purchases", "money", true), new("Expenses", "money", true)], rows);
            }
        }
    }

    private static T[] Cut<T>(bool seesCost, T[] row, int costColumns) => seesCost ? row : row[..^costColumns];
    private static long Margin(long net, long cost) => net == 0 ? 0 : Domain.Pricing.DivRound((Int128)(net - cost) * 10000, net);

    public static string MethodName(string m) => m switch { "cash" => "Cash", "card" => "Card", "wallet" => "Mobile wallet", "account" => "On credit", "points" => "Points", "cheque" => "Cheque",
        "visa" => "Visa", "mastercard" => "Mastercard", "amex" => "Amex", "discover" => "Discover", "store" => "Store card", "other" => "Other card", _ => m };

    private static string Csv(Report r)
    {
        var sb = new StringBuilder();
        sb.AppendLine(string.Join(',', r.Columns.Select(c => Cell(c.Name))));
        foreach (var row in r.Rows) sb.AppendLine(string.Join(',', row.Select((v, i) => Cell(v switch
        {
            null => "",
            DateOnly d => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            long or int when r.Columns[i].Type is "money" or "percent" => (Convert.ToInt64(v) / 100m).ToString("0.00", CultureInfo.InvariantCulture),
            long q when r.Columns[i].Type == "qty" => (q / 1000m).ToString("0.###", CultureInfo.InvariantCulture),
            _ => Convert.ToString(v, CultureInfo.InvariantCulture) ?? "",
        }, v is string))));
        return sb.ToString();
    }

    /// <summary>A product named "=HYPERLINK(...)" must open in Excel as text, not run as a formula.</summary>
    internal static string Cell(string s, bool text = true)
    {
        if (text && s.Length > 0 && s[0] is '=' or '+' or '-' or '@' or '\t' or '\r') s = "'" + s;
        return s.Contains(',') || s.Contains('"') || s.Contains('\n') || s.Contains('\r') ? $"\"{s.Replace("\"", "\"\"")}\"" : s;
    }
}
