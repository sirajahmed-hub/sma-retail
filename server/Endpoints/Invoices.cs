using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

public record InvoicePay(Guid StoreId, Guid AccountId, long Amount, string? Method, DateOnly Date, bool Distribute, string? Note);
public record InvoiceRefund(Guid StoreId, Guid AccountId, long Amount, DateOnly Date, string? Reason);
public record InvoiceCharge(long Amount, string? Note);
public record InvoiceVoid(string Reason);
public record InvoiceDelete(Guid[] Ids, string Reason);

/// <summary>The Invoices window: browse, detail, payment, late charges and account statements.</summary>
public static class InvoiceEndpoints
{
    private static readonly Dictionary<string, Expression<Func<Sale, object?>>> Order = new()
    {
        ["date"] = s => s.SoldAt, ["total"] = s => s.Total, ["balance"] = s => s.Due + s.Penalty, ["no"] = s => s.ReceiptNo, ["discount"] = s => s.Discount,
        ["lastPaid"] = s => s.LastPaid, ["lastAmount"] = s => s.LastPaidAmount, ["penalty"] = s => s.Penalty,
    };

    /// <summary>The invoices this person may see that fit the search. Deleted ones are void in the database and only come up when asked for.</summary>
    public static IQueryable<Sale> Fitting(Db db, Current me, string? q, string? by, string? show, Guid? storeId)
    {
        var store = me.StoreFilter(storeId);
        var query = db.Sales.Where(s => s.Kind == "sale" && s.CustomerId != null && s.OnAccount > 0 && (store == null || s.StoreId == store));
        if (show != "all") query = show == "off" ? query.Where(s => s.Voided) : query.Where(s => !s.Voided);
        if (show == "open") query = query.Where(s => s.Due > 0 || s.Penalty > 0);
        if (show == "flagged") query = query.Where(s => s.Flagged);
        foreach (var w in Common.Words(q))
        {
            var like = Common.Like(w);
            query = by switch
            {
                "no" => query.Where(s => EF.Functions.Like(s.ReceiptNo, like)),
                "company" => query.Where(s => db.Customers.Any(c => c.Id == s.CustomerId && EF.Functions.Like(c.Company, like))),
                "account" => query.Where(s => db.Customers.Any(c => c.Id == s.CustomerId && (c.AccountNo == w || c.Number.ToString() == w))),
                "name" => query.Where(s => db.Customers.Any(c => c.Id == s.CustomerId && EF.Functions.Like(c.Name, like))),
                _ => query.Where(s => EF.Functions.Like(s.ReceiptNo, like) || db.Customers.Any(c => c.Id == s.CustomerId && (EF.Functions.Like(c.Name, like) || EF.Functions.Like(c.Company, like) || c.AccountNo == w || EF.Functions.Like(c.Phone, like)))),
            };
        }
        return query;
    }

    /// <summary>The same, for what a person types: names, companies and numbers that begin with it come alone.</summary>
    public static async Task<IQueryable<Sale>> Found(Db db, Current me, string? q, string? by, string? show, Guid? storeId)
    {
        var all = Fitting(db, me, q, by, show, storeId);
        var words = Common.Words(q);
        if (words.Length == 0 || by == "account") return all;
        var start = Common.Start(q!);
        var byNo = all.Where(s => EF.Functions.Like(s.ReceiptNo, start));
        var byCompany = all.Where(s => db.Customers.Any(c => c.Id == s.CustomerId && EF.Functions.Like(c.Company, start)));
        if (by == "no") return await all.Best(byNo);
        if (by == "company") return await all.Best(byCompany);
        var second = all;
        foreach (var word in words.Select(Common.Word)) second = second.Where(s => db.Customers.Any(c => c.Id == s.CustomerId && (EF.Functions.Like(" " + c.Name, word) || EF.Functions.Like(" " + c.Company, word))));
        var named = all.Where(s => db.Customers.Any(c => c.Id == s.CustomerId && (EF.Functions.Like(c.Name, start) || EF.Functions.Like(c.FirstName, start) || EF.Functions.Like(c.LastName, start) || (by != "name" && (EF.Functions.Like(c.Company, start) || EF.Functions.Like(c.Phone, start))))) || (by != "name" && EF.Functions.Like(s.ReceiptNo, start)));
        return await all.Best(named, second);
    }

    public static void Map(RouteGroupBuilder api)
    {
        var invoices = api.MapGroup("/invoices");
        string[] viewers = [Perm.Customers, Perm.Money];

        invoices.MapGet("", async (string? q, string? by, string? show, Guid? storeId, string? sort, bool? desc, int? skip, int? take, Db db, Current me) =>
        {
            var query = (await Found(db, me, q, by, show, storeId)).AsNoTracking();
            IQueryable<Sale> sorted = sort switch
            {
                "first" => query.Sort(s => db.Customers.Where(c => c.Id == s.CustomerId).Select(c => c.FirstName).FirstOrDefault(), desc),
                "last" => query.Sort(s => db.Customers.Where(c => c.Id == s.CustomerId).Select(c => c.LastName).FirstOrDefault(), desc),
                "company" => query.Sort(s => db.Customers.Where(c => c.Id == s.CustomerId).Select(c => c.Company).FirstOrDefault(), desc),
                "account" => query.Sort(s => db.Customers.Where(c => c.Id == s.CustomerId).Select(c => c.AccountNo).FirstOrDefault(), desc),
                _ => query.Sort(Order.GetValueOrDefault(sort ?? "") ?? Order["date"], desc ?? string.IsNullOrEmpty(sort)),
            };
            var taxes = from l in db.SaleLines
                        join v in db.Variants on l.VariantId equals v.Id
                        join p in db.Products on v.ProductId equals p.Id
                        join t in db.TaxRates on p.TaxRateId equals t.Id
                        select new { l.SaleId, t.Number, l.Tax };
            return new
            {
                Total = await query.CountAsync(), Ticked = await Fitting(db, me, null, null, show == "off" ? "off" : null, storeId).CountAsync(s => s.Flagged), Owed = await query.SumAsync(s => s.Due + s.Penalty),
                Rows = await sorted.Skip(Math.Max(0, skip ?? 0)).Take(Math.Clamp(take ?? 100, 1, 500)).Select(s => new
                {
                    s.Id, s.Flagged, s.CustomerId, Customer = db.Customers.Where(c => c.Id == s.CustomerId).Select(c => new { c.FirstName, c.LastName, c.Company, c.AccountNo, c.Number }).FirstOrDefault(),
                    Date = s.SoldAt, s.Total, Balance = s.Due + s.Penalty, s.ReceiptNo, s.Discount, SoldBy = db.Users.Where(u => u.Id == s.UserId).Select(u => u.FullName).FirstOrDefault(), s.LastPaid, s.LastPaidAmount, s.Penalty,
                    Tax1 = taxes.Where(t => t.SaleId == s.Id && t.Number != 2).Sum(t => t.Tax), Tax2 = taxes.Where(t => t.SaleId == s.Id && t.Number == 2).Sum(t => t.Tax),
                    s.ShipTo, s.BillTo, s.Note, s.Voided, Store = db.Stores.Where(x => x.Id == s.StoreId).Select(x => x.Name).FirstOrDefault(),
                }).ToListAsync(),
            };
        }).Needs(viewers);

        invoices.MapGet("/{id:guid}", async (Guid id, Db db, Current me, InvoiceService service, SettingsStore settings, TimeProvider clock, RfidService rfid) =>
        {
            var (s, c) = await Find(db, me, id);
            var store = await db.Stores.AsNoTracking().FirstAsync(x => x.Id == s.StoreId);
            var (months, late) = s.Voided ? (0, 0) : await service.Late(s, store.DateAt(clock.GetUtcNow().UtcDateTime));
            var lines = await db.SaleLines.AsNoTracking().Where(l => l.SaleId == id).OrderBy(l => l.LineNo).Select(l => new { l.Id, l.VariantId, Sku = db.Variants.Where(v => v.Id == l.VariantId).Select(v => v.Sku).FirstOrDefault(), l.Description, l.Qty, l.UnitPrice, l.Discount, l.Tax, l.TaxBp, l.Total, l.Returned, l.Epcs, l.Serials }).ToListAsync();
            var epcs = await rfid.OnReceipts(lines.Select(l => new ReceiptLine(l.Id, id, l.VariantId, l.Qty, l.Returned, l.Epcs)));
            return new
            {
                s.Id, s.ReceiptNo, Date = s.SoldAt, s.Total, s.Gross, s.Discount, s.Tax, s.Rounding, s.OnAccount, s.Due, s.Penalty, Balance = s.Due + s.Penalty, s.LastPaid, s.LastPaidAmount, s.BillTo, s.ShipTo, s.Note, s.Voided, s.VoidReason, s.Flagged, s.StoreId,
                SoldBy = await db.Users.Where(u => u.Id == s.UserId).Select(u => u.FullName).FirstOrDefaultAsync(),
                Customer = new { c.Id, c.Number, c.Name, c.Company, c.AccountNo, c.Phone, c.Balance, Address = SalesService.AddressOf(c) },
                Store = new { store.Name, Address = string.Join('\n', new[] { store.Address, store.Address2, string.Join(", ", new[] { store.City, store.State, store.Zip }.Where(x => x != "")), store.Country }.Where(x => x != "")), store.Phone, store.Fax, store.TaxNumber, store.Currency, store.TimeZone, store.PricesIncludeTax },
                Business = await settings.Get("business.name"), Header = await settings.Get("invoice.header"), Footer = await settings.Get("invoice.footer"),
                Lines = lines.Select(l => new { l.Id, l.Sku, l.Description, l.Qty, l.UnitPrice, l.Discount, l.Tax, l.TaxBp, l.Total, l.Returned, Epcs = epcs[l.Id], l.Serials }),
                PaidThen = await db.Payments.Where(p => p.SaleId == id && p.Method != "account").Select(p => new { p.Method, p.Amount }).ToListAsync(),
                Payments = await db.InvoicePayments.AsNoTracking().Where(p => p.SaleId == id).OrderBy(p => p.At).Select(p => new { p.Id, p.Kind, p.Amount, p.Charge, p.Method, p.Date, p.Note, By = db.Users.Where(u => u.Id == p.UserId).Select(u => u.FullName).FirstOrDefault() }).ToListAsync(),
                LateMonths = months, LateCharge = late,
            };
        }).Needs(viewers);

        invoices.MapPost("/{id:guid}/pay", async (Guid id, InvoicePay b, Db db, Current me, InvoiceService service) =>
        {
            var (s, c) = await Find(db, me, id, change: true);
            await service.Pay(c, s, b.Distribute, b.StoreId, b.AccountId, b.Amount, b.Method, b.Date, b.Note);
            return Results.NoContent();
        }).Needs(Perm.Money);

        invoices.MapPost("/{id:guid}/refund", async (Guid id, InvoiceRefund b, Db db, Current me, InvoiceService service) =>
        {
            var (s, c) = await Find(db, me, id, change: true);
            await service.Refund(c, s, b.StoreId, b.AccountId, b.Amount, b.Date, b.Reason);
            return Results.NoContent();
        }).Needs(Perm.Money);

        invoices.MapPost("/{id:guid}/charge", async (Guid id, InvoiceCharge b, Db db, Current me, InvoiceService service) =>
        {
            var (s, c) = await Find(db, me, id, change: true);
            await service.Charge(c, s, b.Amount, b.Note);
            return Results.NoContent();
        }).Needs(Perm.Money);

        invoices.MapPost("/{id:guid}/void", async (Guid id, InvoiceVoid b, Db db, Current me, SalesService sales) =>
        {
            await Find(db, me, id, change: true);
            await sales.VoidInvoice(id, b.Reason);
            return Results.NoContent();
        }).Needs(Perm.Void);

        // Delete in the window. A receipt can never be erased: it is made void, the goods and the debt go back, and the list leaves it out. All of them or none.
        invoices.MapPost("/delete", async (InvoiceDelete b, Db db, Current me, SalesService sales) =>
        {
            if (b.Ids is not { Length: > 0 and <= 100 }) throw new Refuse("invoice.ids", "Choose between 1 and 100 invoices.");
            foreach (var id in b.Ids.Distinct())
            {
                var (s, _) = await Find(db, me, id, change: true);
                try { await sales.VoidInvoice(id, b.Reason); }
                catch (Refuse e) { throw new Refuse(e.Code, $"{s.ReceiptNo} cannot be deleted. {e.Message}{(b.Ids.Length > 1 ? " None of them was deleted." : "")}", e.Status); }
                s.Flagged = false;
            }
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).Needs(Perm.Void);

        // For one customer, or for everyone with a flagged invoice: what was owed before, what happened, and what is owed now.
        invoices.MapGet("/statements", async (DateOnly from, DateOnly to, Guid? customerId, Db db, Current me, SettingsStore settings) =>
        {
            if (from > to || to.DayNumber - from.DayNumber > 1100) throw new Refuse("statement.dates", "Choose up to three years, with the first day before the last.");
            var ids = customerId is { } one ? [one] : await Fitting(db, me, null, null, "flagged", null).Select(s => s.CustomerId!.Value).Distinct().Take(200).ToListAsync();
            if (ids.Count == 0) throw new Refuse("statement.none", "Flag an invoice of each customer who should get a statement.");
            var mine = me.User!.StoreId;
            var store = await db.Stores.AsNoTracking().Where(s => mine == null || s.Id == mine).OrderByDescending(s => s.Active).ThenBy(s => s.Name).FirstAsync();
            var zone = StoreClock.Zone(store.TimeZone);
            var (start, end) = (TimeZoneInfo.ConvertTimeToUtc(from.ToDateTime(TimeOnly.MinValue), zone), TimeZoneInfo.ConvertTimeToUtc(to.AddDays(1).ToDateTime(TimeOnly.MinValue), zone));
            var rows = new List<object>();
            foreach (var c in await db.Customers.AsNoTracking().Where(c => ids.Contains(c.Id)).OrderBy(c => c.Name).ToListAsync())
            {
                var before = await db.CustomerEntries.Where(e => e.CustomerId == c.Id && e.At < start).SumAsync(e => e.Amount);
                var entries = await db.CustomerEntries.AsNoTracking().Where(e => e.CustomerId == c.Id && e.At >= start && e.At < end && e.Amount != 0).OrderBy(e => e.At).Select(e => new { e.At, e.Kind, e.Amount, e.Note }).ToListAsync();
                rows.Add(new { c.Id, c.Name, c.AccountNo, Address = SalesService.AddressOf(c), c.Phone, Opening = before, Entries = entries, Closing = before + entries.Sum(e => e.Amount) });
            }
            return new { Business = await settings.Get("business.name"), Header = await settings.Get("invoice.header"), Footer = await settings.Get("invoice.footer"), Store = new { store.Name, store.Address, store.Phone, store.TimeZone }, Customers = rows };
        }).Needs(viewers);
    }

    private static async Task<(Sale, Customer)> Find(Db db, Current me, Guid id, bool change = false)
    {
        var s = await db.Sales.FirstOrDefaultAsync(s => s.Id == id && s.Kind == "sale" && s.OnAccount > 0 && s.CustomerId != null) ?? throw Refuse.NotFound("That invoice");
        me.NeedStore(s.StoreId);
        if (change && s.Voided) throw new Refuse("sale.voided", "That invoice was deleted.");
        return (s, (await db.Customers.FindAsync(s.CustomerId!.Value))!);
    }
}
