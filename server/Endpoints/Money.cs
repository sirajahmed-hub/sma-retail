using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

public record CustomerPay(Guid StoreId, Guid AccountId, long Amount, DateOnly Date, string? Note, string? Method = null);
public record PointsBody(long Points, string Reason);
public record ExpenseBody(Guid StoreId, Guid AccountId, string Category, string? Note, long Amount, DateOnly Date);
public record AccountBody(string Name, string Kind, Guid? StoreId, bool Active);
public record ReviewBody(string? Note);

public static class MoneyEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        // ---------- customers ----------

        api.MapGet("/customers", async (string? q, bool? owing, int? page, Db db) =>
        {
            q = (q ?? "").Trim();
            var like = Common.Like(q);
            var query = db.Customers.AsNoTracking().Where(c => (q == "" || EF.Functions.Like(c.Name, like) || EF.Functions.Like(c.Company, like) || EF.Functions.Like(c.Phone, like) || EF.Functions.Like(c.Mobile, like) || EF.Functions.Like(c.City, like) || EF.Functions.Like(c.Email, like) || EF.Functions.Like(c.ClientType, like) || c.Number.ToString() == q || c.AccountNo == q) && (owing != true || c.Balance > 0));
            return new
            {
                Total = await query.CountAsync(), Owed = await query.SumAsync(c => c.Balance),
                Rows = await query.OrderBy(c => c.Name).Skip(Math.Max(0, page ?? 0) * 50).Take(50).Select(c => new { c.Id, c.Number, c.Name, c.Company, c.City, c.ClientType, c.Phone, c.Mobile, c.Email, c.PriceLevel, c.DiscountBp, c.LastPurchase, c.Flagged, c.CreditLimit, c.Balance, c.Points, c.Active }).ToListAsync(),
            };
        }).Needs(Perm.Customers, Perm.Money);

        // The customer types already in use, offered while typing one.
        api.MapGet("/customers/types", async (Db db) => await db.Customers.Where(c => c.ClientType != "").Select(c => c.ClientType).Distinct().OrderBy(t => t).Take(100).ToListAsync()).Needs(Perm.Customers, Perm.Money);

        api.MapGet("/customers/{id:guid}", async (Guid id, Db db, Current me) =>
        {
            var c = await db.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.Id == id) ?? throw Refuse.NotFound("That customer");
            var store = me.User!.StoreId;
            var sales = await db.Sales.AsNoTracking().Where(s => s.CustomerId == id && (store == null || s.StoreId == store)).OrderByDescending(s => s.SoldAt).Take(50)
                .Select(s => new { s.Id, s.ReceiptNo, s.Kind, s.SoldAt, s.Total, s.Voided, s.ShipTo, s.Note, Items = s.Lines.Count, s.OnAccount, Due = s.Due + s.Penalty, SoldBy = db.Users.Where(u => u.Id == s.UserId).Select(u => u.FullName).FirstOrDefault() }).ToListAsync();
            return new
            {
                c.Id, c.Number, c.Name, c.FirstName, c.LastName, c.Title, c.Company, c.Address1, c.Address2, c.City, c.State, c.Zip, c.Country, c.Phone, c.Ext, c.Fax, c.Mobile, c.Email, c.Website,
                c.ClientType, c.Birthday, c.LastPurchase, c.LastMailing, c.Flagged, c.ExemptTax1, c.ExemptTax2, c.PriceLevel, c.DiscountBp, c.AccountNo, c.CreditLimit, c.Balance, c.Points, c.Expiry, c.ShipTo, c.Notes, c.Active,
                Picture = Photo.Address(await db.Photos.Where(p => p.OwnerId == id).Select(p => p.Data).FirstOrDefaultAsync()),
                Entries = await db.CustomerEntries.AsNoTracking().Where(e => e.CustomerId == id).OrderByDescending(e => e.At).Take(100).Select(e => new { e.Id, e.At, e.Kind, e.Amount, e.Points, e.Note }).ToListAsync(),
                Sales = sales,
            };
        }).Needs(Perm.Customers, Perm.Money);

        api.MapPost("/customers", async (ClientBody b, ClientService clients) => new { (await clients.Add(b)).Id }).Needs(Perm.Customers);

        api.MapPut("/customers/{id:guid}", async (Guid id, ClientBody b, ClientService clients) => { await clients.Change(id, b); return Results.NoContent(); }).Needs(Perm.Customers);

        // Paid without naming an invoice: it goes to the oldest one first.
        api.MapPost("/customers/{id:guid}/pay", async (Guid id, CustomerPay b, Db db, InvoiceService invoices) =>
        {
            var c = await db.Customers.FindAsync(id) ?? throw Refuse.NotFound("That customer");
            await invoices.Pay(c, null, true, b.StoreId, b.AccountId, b.Amount, b.Method, b.Date, b.Note);
            return Results.NoContent();
        }).Needs(Perm.Money);

        api.MapPost("/customers/{id:guid}/points", async (Guid id, PointsBody b, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            var c = await db.Customers.FindAsync(id) ?? throw Refuse.NotFound("That customer");
            var reason = Common.Text(b.Reason, "A reason", 120);
            if (b.Points == 0 || Math.Abs(b.Points) > 1_000_000 || c.Points + b.Points < 0) throw new Refuse("points.amount", "That would leave the customer with fewer than zero points.");
            c.Points += b.Points;
            db.CustomerEntries.Add(new CustomerEntry { CustomerId = id, Kind = "adjust", Points = b.Points, Note = reason, At = clock.GetUtcNow().UtcDateTime, UserId = me.UserId });
            await audit.Write("points.adjusted", c.Name, $"{b.Points:+#;-#}: {reason}");
            return Results.NoContent();
        }).Needs(Perm.Customers);

        // ---------- money ----------

        var money = api.MapGroup("/money");

        money.MapGet("/accounts", async (Db db, Current me) => await db.MoneyAccounts.AsNoTracking().Where(a => me.User!.StoreId == null || a.StoreId == null || a.StoreId == me.User.StoreId).OrderBy(a => a.Name).ToListAsync()).Needs(Perm.Money);
        money.MapPost("/accounts", async (AccountBody b, Db db, Current me, Audit audit) => { var a = new MoneyAccount { StoreId = b.StoreId }; Fill(a, b, me); db.MoneyAccounts.Add(a); await audit.Write("account.added", a.Name); return new { a.Id }; }).Needs(Perm.Money);
        money.MapPut("/accounts/{id:guid}", async (Guid id, AccountBody b, Db db, Current me, Audit audit) => { var a = await db.MoneyAccounts.FindAsync(id) ?? throw Refuse.NotFound("That account"); Fill(a, b, me); await audit.Write("account.changed", a.Name); return Results.NoContent(); }).Needs(Perm.Money);

        money.MapGet("/entries", async (DateOnly from, DateOnly to, Guid? storeId, string? kind, Db db, Current me) =>
        {
            var store = me.StoreFilter(storeId);
            var rows = await db.MoneyEntries.AsNoTracking().Where(e => e.Date >= from && e.Date <= to && (store == null || e.StoreId == store) && (kind == null || kind == "" || e.Kind == kind))
                .OrderByDescending(e => e.Date).ThenByDescending(e => e.At).Take(500).Select(e => new
                {
                    e.Id, e.Kind, e.Category, e.Note, e.Amount, e.Date, Account = db.MoneyAccounts.Where(a => a.Id == e.AccountId).Select(a => a.Name).FirstOrDefault(),
                    By = db.Users.Where(u => u.Id == e.UserId).Select(u => u.FullName).FirstOrDefault(), Reversed = db.MoneyEntries.Any(r => r.Kind == "reversal" && r.RefId == e.Id),
                }).ToListAsync();
            return rows;
        }).Needs(Perm.Money);

        money.MapPost("/expenses", async (ExpenseBody b, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            me.NeedStore(b.StoreId);
            var account = await Account(db, me, b.AccountId);
            var now = clock.GetUtcNow().UtcDateTime;
            if (b.Date > DateOnly.FromDateTime(now).AddDays(1)) throw new Refuse("expense.date", "The date is in the future.");
            var e = new MoneyEntry { AccountId = account.Id, StoreId = b.StoreId, Kind = "expense", Category = Common.Text(b.Category, "What the expense is for", 60), Note = Common.Text(b.Note, "The note", 200, false), Amount = -Common.Amount(b.Amount, "The expense", allowZero: false), Date = b.Date, At = now, UserId = me.UserId };
            db.MoneyEntries.Add(e);
            await audit.Write("expense.added", e.Category, $"{Money.Show(b.Amount)} from {account.Name}", b.StoreId);
            return new { e.Id };
        }).Needs(Perm.Money);

        // A wrong expense is never erased: it is cancelled by an equal entry the other way.
        money.MapPost("/entries/{id:guid}/reverse", async (Guid id, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            var e = await db.MoneyEntries.AsNoTracking().FirstOrDefaultAsync(e => e.Id == id) ?? throw Refuse.NotFound("That entry");
            me.NeedStore(e.StoreId);
            if (e.Kind != "expense") throw new Refuse("entry.kind", "Only expenses can be reversed here.");
            if (await db.MoneyEntries.AnyAsync(r => r.Kind == "reversal" && r.RefId == id)) throw new Refuse("entry.reversed", "That was already reversed.", 409);
            db.MoneyEntries.Add(new MoneyEntry { AccountId = e.AccountId, StoreId = e.StoreId, Kind = "reversal", Category = e.Category, Note = "Reversed: " + e.Note, Amount = -e.Amount, Date = e.Date, RefId = id, At = clock.GetUtcNow().UtcDateTime, UserId = me.UserId });
            await audit.Write("expense.reversed", e.Category, Money.Show(-e.Amount), e.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Money);

        money.MapGet("/dues", async (Db db) => new
        {
            Suppliers = await db.Suppliers.Select(s => new { s.Id, s.Name, Owed = db.SupplierEntries.Where(e => e.SupplierId == s.Id).Sum(e => e.Amount), NextDue = db.SupplierEntries.Where(e => e.SupplierId == s.Id && e.Kind == "bill").Max(e => e.Due) }).Where(s => s.Owed != 0).OrderByDescending(s => s.Owed).ToListAsync(),
            Customers = await db.Customers.Where(c => c.Balance != 0).OrderByDescending(c => c.Balance).Select(c => new { c.Id, c.Name, c.Phone, Owed = c.Balance, c.CreditLimit }).Take(200).ToListAsync(),
        }).Needs(Perm.Money);

        // ---------- sales ----------

        var sales = api.MapGroup("/sales");

        sales.MapGet("", async (DateOnly from, DateOnly to, Guid? storeId, string? q, string? show, int? page, int? size, Db db, Current me) =>
        {
            var store = me.StoreFilter(storeId);
            q = (q ?? "").Trim().ToUpperInvariant();
            // A whole receipt number, as the barcode on a receipt gives it, is found whatever its date.
            var query = db.Sales.AsNoTracking().Where(s => ((s.BusinessDate >= from && s.BusinessDate <= to) || (q != "" && s.ReceiptNo == q)) && (store == null || s.StoreId == store) && (q == "" || s.ReceiptNo.Contains(q))
                && (show == null || show == "" || (show == "flagged" && s.Flags != "" && s.ReviewedAt == null) || (show == "voided" && s.Voided) || (show == "returns" && s.Kind == "return") || (show == "offline" && s.MadeOffline)));
            return new
            {
                Total = await query.CountAsync(), Sum = await query.Where(s => !s.Voided).SumAsync(s => s.Total + s.Rounding),
                Rows = await query.OrderByDescending(s => s.SoldAt).Page(page, size, 50).Select(s => new
                {
                    s.Id, s.ReceiptNo, s.Kind, s.SoldAt, s.Total, s.Rounding, s.Voided, s.Flags, Reviewed = s.ReviewedAt != null, s.MadeOffline, Items = s.Lines.Count, Methods = s.Payments.Select(p => p.Method).ToList(),
                    Store = db.Stores.Where(x => x.Id == s.StoreId).Select(x => x.Name).FirstOrDefault(), Cashier = db.Users.Where(u => u.Id == s.UserId).Select(u => u.FullName).FirstOrDefault(),
                }).ToListAsync(),
            };
        }).Needs(Perm.Reports, Perm.Review);

        sales.MapGet("/{id:guid}", async (Guid id, Db db, Current me, RfidService rfid) =>
        {
            var s = await db.Sales.AsNoTracking().Include(s => s.Lines).Include(s => s.Payments).AsSplitQuery().FirstOrDefaultAsync(s => s.Id == id) ?? throw Refuse.NotFound("That sale");
            me.NeedStore(s.StoreId);
            var cost = me.Can(Perm.Cost);
            async Task<string?> Name(Guid? uid) => uid is null ? null : await db.Users.Where(u => u.Id == uid).Select(u => u.FullName).FirstOrDefaultAsync();
            var epcs = await rfid.OnReceipts(s.Lines.Select(l => new ReceiptLine(l.Id, s.Id, l.VariantId, l.Qty, l.Returned, l.Epcs)));
            return new
            {
                s.Id, s.ReceiptNo, s.Kind, s.SoldAt, s.ReceivedAt, s.BusinessDate, s.Gross, s.Discount, s.Tax, s.Total, s.Rounding, Cost = cost ? s.Cost : (long?)null, s.Coupon, s.Voided, s.VoidedAt, Reason = s.VoidReason, s.MadeOffline, s.ReviewedAt, s.StoreId,
                Flags = s.Flags.Split(',', StringSplitOptions.RemoveEmptyEntries), Cashier = await Name(s.UserId), VoidedBy = await Name(s.VoidedBy), ReviewedBy = await Name(s.ReviewedBy),
                Store = await db.Stores.Where(x => x.Id == s.StoreId).Select(x => x.Name).FirstAsync(), Till = await db.Tills.Where(t => t.Id == s.TillId).Select(t => t.Name).FirstAsync(),
                Customer = await db.Customers.Where(c => c.Id == s.CustomerId).Select(c => new { c.Id, c.Name, c.Phone }).FirstOrDefaultAsync(),
                Original = await db.Sales.Where(o => o.Id == s.OriginalSaleId).Select(o => new { o.Id, o.ReceiptNo }).FirstOrDefaultAsync(),
                Returns = await db.Sales.Where(o => o.OriginalSaleId == s.Id).Select(o => new { o.Id, o.ReceiptNo, o.Total }).ToListAsync(),
                Lines = s.Lines.OrderBy(l => l.LineNo).Select(l => new { l.Id, l.Description, l.Qty, l.UnitPrice, l.Discount, l.DiscountName, l.TaxBp, l.Tax, l.Total, Cost = cost ? l.Cost : (long?)null, l.Returned, Epcs = epcs[l.Id], l.Serials }),
                Payments = s.Payments.Select(p => new { p.Method, p.Amount, p.Reference }),
            };
        }).Needs(Perm.Reports, Perm.Review);

        // The receipt once more, in the shape the till prints it from.
        sales.MapGet("/{id:guid}/receipt", async (Guid id, Db db, Current me) =>
        {
            var s = await db.Sales.AsNoTracking().Include(s => s.Lines).Include(s => s.Payments).AsSplitQuery().FirstOrDefaultAsync(s => s.Id == id) ?? throw Refuse.NotFound("That sale");
            me.NeedStore(s.StoreId);
            return new
            {
                Store = TillEndpoints.Shown(await db.Stores.AsNoTracking().FirstAsync(x => x.Id == s.StoreId)),
                Sale = new
                {
                    s.Id, s.ReceiptNo, s.Kind, s.SoldAt, s.Gross, s.Discount, s.Tax, s.Total, s.Rounding, s.Voided, s.BillTo, s.ShipTo, s.Note,
                    Till = await db.Tills.Where(t => t.Id == s.TillId).Select(t => t.Name).FirstAsync(), Cashier = await db.Users.Where(u => u.Id == s.UserId).Select(u => u.FullName).FirstAsync(),
                    Customer = await db.Customers.Where(c => c.Id == s.CustomerId).Select(c => c.Name).FirstOrDefaultAsync(),
                    Lines = s.Lines.OrderBy(l => l.LineNo).Select(l => new { l.Id, l.Description, l.Qty, l.UnitPrice, l.Discount, l.DiscountName, l.TaxBp, l.Tax, l.Total, l.Serials }),
                    Payments = s.Payments.Select(p => new { p.Method, p.Card, p.Amount, p.Reference }),
                },
            };
        }).Needs(Perm.Reports, Perm.Review);

        sales.MapPost("/{id:guid}/review", async (Guid id, ReviewBody b, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            var s = await db.Sales.FindAsync(id) ?? throw Refuse.NotFound("That sale");
            me.NeedStore(s.StoreId);
            if (s.Flags == "" || s.ReviewedAt is not null) return Results.NoContent();
            if (s.UserId == me.UserId) throw new Refuse("review.own", "Someone else must review your own sale.", 403);
            s.ReviewedAt = clock.GetUtcNow().UtcDateTime; s.ReviewedBy = me.UserId;
            await audit.Write("sale.reviewed", s.ReceiptNo, $"{s.Flags}. {Common.Text(b.Note, "The note", 200, false)}", s.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Review);
    }

    /// <summary>Money never moves without a named account to move from or to.</summary>
    public static async Task<MoneyAccount> Account(Db db, Current me, Guid id)
    {
        var a = await db.MoneyAccounts.FirstOrDefaultAsync(a => a.Id == id && a.Active) ?? throw new Refuse("account.needed", "Choose the account the money moves through.");
        if (a.StoreId is { } s) me.NeedStore(s);
        return a;
    }

    private static void Fill(MoneyAccount a, AccountBody b, Current me)
    {
        // Someone at one store may use a shared account, but only change their own store's.
        if (me.User!.StoreId is { } mine && (a.StoreId != mine || b.StoreId != mine)) throw new Refuse("store.denied", "You can only change your own store's accounts.", 403);
        if (b.Kind is not ("cash" or "bank" or "wallet")) throw new Refuse("account.kind", "Choose cash, bank or wallet.");
        a.Name = Common.Text(b.Name, "The account name", 80); a.Kind = b.Kind; a.StoreId = b.StoreId; a.Active = b.Active;
    }
}
