using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Domain;
using SmaRetail.Endpoints;
using SmaRetail.Security;

namespace SmaRetail.Services;

/// <summary>
/// Sales on account, the Accounts Receivable of Retail Plus (INVOICES.DBF). A sale is an invoice when part of it went on the customer's account.
/// What a customer owes is kept twice, as one balance and by invoice, and everything here changes both together.
/// </summary>
public sealed class InvoiceService(Db db, SettingsStore settings, Audit audit, Current me, TimeProvider clock)
{
    public static readonly string[] Methods = ["cash", "card", "wallet", "cheque", "bank"];
    private DateTime Now => clock.GetUtcNow().UtcDateTime;

    /// <summary>
    /// Takes an amount off what is owed: the given invoice first, then the others from the oldest on. The late charge goes before the balance.
    /// Returns what each invoice got. Anything left over stays as credit on the customer's balance.
    /// </summary>
    public static async Task<List<(Sale Sale, long Balance, long Charge)>> TakeOff(Db db, Guid customerId, long amount, Sale? first = null, bool others = true, bool charges = true)
    {
        var open = new List<Sale>();
        if (first is not null) open.Add(first);
        if (others) open.AddRange((await db.Sales.Where(s => s.CustomerId == customerId && !s.Voided && (s.Due > 0 || s.Penalty > 0)).OrderBy(s => s.SoldAt).ToListAsync()).Where(s => s.Id != first?.Id));
        var parts = new List<(Sale, long, long)>();
        foreach (var s in open)
        {
            var charge = charges ? Math.Min(amount, s.Penalty) : 0;
            var due = Math.Min(amount - charge, s.Due);
            if (charge + due == 0) continue;
            s.Penalty -= charge; s.Due -= due; amount -= charge + due;
            parts.Add((s, due, charge));
            if (amount == 0) break;
        }
        return parts;
    }

    /// <summary>A payment on one invoice, or spread over all of them when there is no invoice or <paramref name="spread"/> is set.</summary>
    public async Task Pay(Customer c, Sale? invoice, bool spread, Guid storeId, Guid accountId, long amount, string? method, DateOnly date, string? note)
    {
        me.NeedStore(storeId);
        var account = await MoneyEndpoints.Account(db, me, accountId);
        Common.Amount(amount, "The payment", allowZero: false);
        method = method is null or "" ? account.Kind : method;
        if (!Methods.Contains(method)) throw new Refuse("payment.method", "Choose how it was paid.");
        Sensible(date);
        if (amount > c.Balance) throw new Refuse("customer.overpaid", $"{c.Name} owes {Money.Show(c.Balance)}, so this payment is too much.");
        if (invoice is not null && !spread && amount > invoice.Due + invoice.Penalty)
            throw new Refuse("invoice.overpaid", $"Only {Money.Show(invoice.Due + invoice.Penalty)} is owed on {invoice.ReceiptNo}. Tick \"Distribute this payment\" to pay the other invoices too.");
        var text = Common.Text(note, "The note", 120, false);
        var parts = await TakeOff(db, c.Id, amount, spread ? null : invoice, others: spread || invoice is null);
        foreach (var (s, due, charge) in parts)
        {
            s.LastPaid = date; s.LastPaidAmount = due + charge;
            db.InvoicePayments.Add(new InvoicePayment { SaleId = s.Id, CustomerId = c.Id, Kind = "payment", Amount = due, Charge = charge, Method = method, Date = date, Note = text, At = Now, UserId = me.UserId });
        }
        var on = string.Join(", ", parts.Take(6).Select(p => p.Sale.ReceiptNo)) + (parts.Count > 6 ? "…" : "");
        Book(c, storeId, account, "payment", amount, date, text != "" ? text : on != "" ? on : account.Name);
        await audit.Write("customer.paid", c.Name, $"{Money.Show(amount)} into {account.Name}" + (on == "" ? "" : $" for {on}"), storeId);
    }

    /// <summary>Gives back money that was paid on an invoice, so that much is owed again.</summary>
    public async Task Refund(Customer c, Sale s, Guid storeId, Guid accountId, long amount, DateOnly date, string? reason)
    {
        me.NeedStore(storeId);
        var account = await MoneyEndpoints.Account(db, me, accountId);
        Common.Amount(amount, "The refund", allowZero: false);
        Sensible(date);
        var why = Common.Text(reason, "A reason", 120);
        var paid = await db.InvoicePayments.Where(p => p.SaleId == s.Id && (p.Kind == "payment" || p.Kind == "refund")).GroupBy(p => 1).Select(g => new { Due = g.Sum(p => p.Amount), Charge = g.Sum(p => p.Charge) }).FirstOrDefaultAsync();
        var most = (paid?.Due ?? 0) + (paid?.Charge ?? 0);
        if (amount > most) throw new Refuse("invoice.refund", most == 0 ? $"No payment was made on {s.ReceiptNo}, so there is nothing to give back." : $"Only {Money.Show(most)} was paid on {s.ReceiptNo}.");
        var due = Math.Min(amount, paid!.Due);
        s.Due += due; s.Penalty += amount - due;
        db.InvoicePayments.Add(new InvoicePayment { SaleId = s.Id, CustomerId = c.Id, Kind = "refund", Amount = -due, Charge = due - amount, Method = account.Kind, Date = date, Note = why, At = Now, UserId = me.UserId });
        Book(c, storeId, account, "refund", -amount, date, $"{s.ReceiptNo}: {why}");
        await audit.Write("invoice.refunded", s.ReceiptNo, $"{Money.Show(amount)} from {account.Name}: {why}", storeId);
    }

    /// <summary>Adds a late charge. (PENALTY)</summary>
    public async Task Charge(Customer c, Sale s, long amount, string? note)
    {
        Common.Amount(amount, "The late charge", allowZero: false);
        if (s.Due == 0) throw new Refuse("invoice.paid", $"{s.ReceiptNo} is paid, so there is nothing to charge for.");
        if (amount > s.Due) throw new Refuse("invoice.charge", "A late charge cannot be more than what is owed.");
        s.Penalty += amount; c.Balance += amount;
        var text = Common.Text(note, "The note", 120, false);
        db.InvoicePayments.Add(new InvoicePayment { SaleId = s.Id, CustomerId = c.Id, Kind = "charge", Charge = amount, Date = DateOnly.FromDateTime(Now), Note = text, At = Now, UserId = me.UserId });
        db.CustomerEntries.Add(new CustomerEntry { CustomerId = c.Id, Kind = "charge", Amount = amount, Note = s.ReceiptNo, RefId = s.Id, At = Now, UserId = me.UserId });
        await audit.Write("invoice.charged", s.ReceiptNo, $"Late charge {Money.Show(amount)}", s.StoreId);
    }

    /// <summary>The months an invoice is late, counted from the last payment or charge, and the charge that goes with them. Nothing within the days of grace.</summary>
    public async Task<(int Months, long Amount)> Late(Sale s, DateOnly today)
    {
        var rate = SettingsStore.PercentBp(await settings.Get("invoice.penalty"));
        var charged = await db.InvoicePayments.Where(p => p.SaleId == s.Id && p.Kind == "charge").MaxAsync(p => (DateOnly?)p.Date);
        var since = new[] { s.BusinessDate, s.LastPaid ?? s.BusinessDate, charged ?? s.BusinessDate }.Max();
        if (rate == 0 || s.Due <= 0 || since.AddDays((int)await settings.Number("invoice.grace")) >= today) return (0, 0);
        var months = 1;
        while (since.AddMonths(months + 1) <= today) months++;
        return (months, Pricing.DivRound((Int128)s.Due * rate * months, 10000));
    }

    private void Sensible(DateOnly date)
    {
        var today = DateOnly.FromDateTime(Now);
        if (date > today.AddDays(1) || date < today.AddYears(-5)) throw new Refuse("payment.date", "That payment date is not possible.");
    }

    private void Book(Customer c, Guid storeId, MoneyAccount account, string kind, long amount, DateOnly date, string note)
    {
        var e = new CustomerEntry { CustomerId = c.Id, Kind = kind, Amount = -amount, Note = SalesService.Clip(note, 200), At = Now, UserId = me.UserId };
        c.Balance -= amount;
        db.CustomerEntries.Add(e);
        db.MoneyEntries.Add(new MoneyEntry { AccountId = account.Id, StoreId = storeId, Kind = "customer", Category = amount > 0 ? "Customer payment" : "Customer refund", Note = c.Name, Amount = amount, Date = date, RefId = e.Id, At = Now, UserId = me.UserId });
    }
}
