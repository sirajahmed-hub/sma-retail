using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Domain;
using SmaRetail.Security;

namespace SmaRetail.Services;

public record SaleLineIn(Guid Id, Guid VariantId, long Qty, long UnitPrice, int DiscountBp, long DiscountAmount,
    long Discount, string? DiscountName, int TaxBp, long Tax, long Total, string? Description, string[]? Epcs, long? LabelTotal = null);
public record PaymentIn(string Method, long Amount, string? Reference, string? Card = null);
public record ApprovalIn(string Permission, string? Token, Guid? UserId);
public record SaleIn(Guid Id, Guid ShiftId, string ReceiptNo, DateTime SoldAt, Guid UserId, Guid? CustomerId, string? Coupon,
    int CartDiscountBp, long CartDiscountAmount, long Gross, long Discount, long Tax, long Total, long Rounding, bool Offline,
    SaleLineIn[] Lines, PaymentIn[] Payments, ApprovalIn[]? Approvals, string? ShipTo = null, string? Note = null, Guid[]? Orders = null);
public record ShiftOpenIn(Guid Id, Guid UserId, DateTime At, long OpeningCash);
public record ShiftCloseIn(Guid Id, Guid UserId, DateTime At, long CountedCash, string? Note);
public record CashMoveIn(Guid Id, Guid ShiftId, Guid UserId, DateTime At, long Amount, string? Reason, ApprovalIn[]? Approvals);
public record TillEvent(string Type, JsonElement Data);
public record EventResult(Guid Id, string Status, string? Code = null, string? Message = null, string? Flags = null);

public record ReturnLineIn(Guid LineId, long Qty, bool Restock, string[]? Epcs);
public record ReturnIn(Guid Id, Guid ShiftId, Guid SaleId, string ReceiptNo, string Method, string Reason, ReturnLineIn[] Lines, ApprovalIn[]? Approvals, bool Preview);

/// <summary>
/// Takes in what tills have done. A till may have been offline, so the customer may already have left
/// with the goods: a sale that looks wrong is kept and flagged for a person to review. It is refused
/// only when it cannot be a real sale (it does not add up, or the product never existed).
/// </summary>
public sealed class SalesService(Db db, StockService stock, RfidService rfid, SettingsStore settings, Audit audit, Current me, TimeProvider clock)
{
    private static readonly string[] Methods = ["cash", "card", "wallet", "cheque", "account", "points"];
    public static readonly string[] Cards = ["visa", "mastercard", "amex", "discover", "store", "other"];
    private DateTime Now => clock.GetUtcNow().UtcDateTime;

    private static Refuse Bad(string code, string message) => new(code, message, 422);

    // ---------- shifts ----------

    public async Task<EventResult> OpenShift(ShiftOpenIn x, Till till)
    {
        if (await db.Shifts.AnyAsync(s => s.Id == x.Id)) return new(x.Id, "done");
        if (x.OpeningCash is < 0 or > 100_000_000_00) throw Bad("shift.cash", "The opening cash is not a sensible amount.");
        if (await db.Shifts.AnyAsync(s => s.TillId == till.Id && s.ClosedAt == null))
            throw Bad("shift.open", "This till already has an open shift. Close it first.");
        await Staff(x.UserId, till);
        db.Shifts.Add(new Shift { Id = x.Id, StoreId = till.StoreId, TillId = till.Id, OpenedBy = x.UserId, OpenedAt = SaneTime(x.At), OpeningCash = x.OpeningCash });
        await db.SaveChangesAsync();
        return new(x.Id, "done");
    }

    public async Task<EventResult> CloseShift(ShiftCloseIn x, Till till)
    {
        var s = await db.Shifts.FirstOrDefaultAsync(s => s.Id == x.Id && s.TillId == till.Id) ?? throw Bad("shift.unknown", "That shift is not known.");
        if (s.ClosedAt is not null) return new(x.Id, "done");
        if (x.CountedCash is < 0 or > 100_000_000_00) throw Bad("shift.cash", "The counted cash is not a sensible amount.");
        await Staff(x.UserId, till);
        s.ClosedAt = SaneTime(x.At);
        s.ClosedBy = x.UserId;
        s.CountedCash = x.CountedCash;
        s.Note = Clip(x.Note, 300);
        await db.SaveChangesAsync();
        var diff = x.CountedCash - await ExpectedCash(s);
        if (diff != 0)
            await audit.Write("shift.difference", till.Name, $"Counted {Money.Show(x.CountedCash)}, difference {Money.Show(diff)}", till.StoreId, await db.Users.FindAsync(x.UserId));
        return new(x.Id, "done");
    }

    public async Task<EventResult> MoveCash(CashMoveIn x, Till till)
    {
        if (await db.CashMoves.AnyAsync(m => m.Id == x.Id)) return new(x.Id, "done");
        var s = await db.Shifts.FirstOrDefaultAsync(s => s.Id == x.ShiftId && s.TillId == till.Id) ?? throw Bad("shift.unknown", "That shift is not known.");
        if (string.IsNullOrWhiteSpace(x.Reason)) throw Bad("cash.reason", "Say why the cash moved.");
        if (x.Amount == 0 || Math.Abs(x.Amount) > 100_000_000_00) throw Bad("shift.cash", "That is not a sensible amount.");
        var user = await Staff(x.UserId, till);
        var allowed = await Allowed(Perm.Drawer, user, till, x.Approvals, SaneTime(x.At));
        db.CashMoves.Add(new CashMove { Id = x.Id, ShiftId = s.Id, Amount = x.Amount, Reason = Clip(x.Reason, 200), At = SaneTime(x.At), UserId = x.UserId });
        await db.SaveChangesAsync();
        await audit.Write(allowed ? "drawer.cash" : "drawer.cash.unapproved", till.Name, $"{Money.Show(x.Amount)}: {Clip(x.Reason, 200)}", till.StoreId, user);
        return new(x.Id, "done", Flags: allowed ? null : "approval");
    }

    public async Task<long> ExpectedCash(Shift s) =>
        s.OpeningCash
        + await db.CashMoves.Where(m => m.ShiftId == s.Id).SumAsync(m => m.Amount)
        + await db.Sales.Where(x => x.ShiftId == s.Id && !x.Voided).SelectMany(x => x.Payments).Where(p => p.Method == "cash").SumAsync(p => p.Amount);

    // ---------- sales ----------

    public async Task<EventResult> Accept(SaleIn x, Till till)
    {
        var existing = await db.Sales.AsNoTracking().FirstOrDefaultAsync(s => s.Id == x.Id);
        if (existing is not null)
            return existing.TillId == till.Id ? new(x.Id, "done", Flags: existing.Flags) : throw Bad("sale.id", "Another till already used this sale id.");

        var store = await db.Stores.FirstAsync(s => s.Id == till.StoreId);
        CheckSums(x, store);
        await TakeReceiptNumber(x.ReceiptNo, store, till);

        var flags = new SortedSet<string>(StringComparer.Ordinal);
        var soldAt = SaneTime(x.SoldAt);
        if (x.SoldAt > Now.AddMinutes(10) || x.SoldAt < Now.AddDays(-31)) flags.Add("time");

        var shift = await db.Shifts.FirstOrDefaultAsync(s => s.Id == x.ShiftId && s.TillId == till.Id)
            ?? throw Bad("shift.unknown", "The shift this sale belongs to is not known.");
        if (shift.ClosedAt is { } closed && closed < soldAt) flags.Add("time");

        var user = await db.Users.Include(u => u.Role).FirstOrDefaultAsync(u => u.Id == x.UserId) ?? throw Bad("staff.unknown", "The cashier on this sale is not known.");
        if (!user.Active || (user.StoreId is { } us && us != store.Id) || !user.Role!.PermissionSet().Contains(Perm.Sell)) flags.Add("staff");
        if (!x.Offline && me.User is not null && me.User.Id != x.UserId) flags.Add("staff");

        Customer? customer = null;
        if (x.CustomerId is { } cid) customer = await db.Customers.FindAsync(cid) ?? throw Bad("customer.unknown", "The customer on this sale is not known.");

        // Prices and tax, as they stood when the sale was made.
        var ids = x.Lines.Select(l => l.VariantId).Distinct().ToList();
        var variants = await db.Variants.Include(v => v.Product).Where(v => ids.Contains(v.Id)).ToDictionaryAsync(v => v.Id);
        if (variants.Count != ids.Count) throw Bad("product.unknown", "A product on this sale is not known.");
        var rates = await db.TaxRates.ToDictionaryAsync(t => t.Id);
        var priceThen = await PricesAt(ids, soldAt);
        bool priceOverridden = false, taxRemoved = false;
        // Goods a customer ordered earlier and collects now. What they paid for in advance costs nothing today.
        var ordered = x.Orders is { Length: > 0 and <= 500 } list ? await db.CustomerOrders.Where(o => list.Contains(o.Id) && o.StoreId == store.Id && o.Status == "open").ToListAsync() : [];
        foreach (var l in x.Lines)
        {
            var v = variants[l.VariantId];
            var rate = rates[v.Product!.TaxRateId];
            var taxFree = l.TaxBp == 0 && rate.RateBp > 0;
            if (taxFree) { if (customer?.FreeOf(rate.Number) != true) taxRemoved = true; }
            else if (l.TaxBp != rate.RateBp) flags.Add("tax");
            // The regular price always, the customer's own level, and any level the quantity reaches. As it is now, or as it was when the sale was made.
            bool Fits(long price) => price > 0 && l.UnitPrice == (taxFree && store.PricesIncludeTax ? Pricing.WithoutTax(price, rate.RateBp) : price) || price == 0 && l.UnitPrice == 0;
            var fits = Fits(v.Price) || (priceThen.TryGetValue((v.Id, 1), out var was) && Fits(was));
            foreach (var (level, price, least) in (ReadOnlySpan<(int, long, long)>)[(2, v.Price2, v.Break2), (3, v.Price3, v.Break3), (4, v.Price4, v.Break4)])
                if (!fits && (customer?.PriceLevel == level || (least > 0 && l.Qty >= least)))
                    fits = (price > 0 && Fits(price)) || (priceThen.GetValueOrDefault((v.Id, level)) is > 0 and var then && Fits(then));
            if (!fits && !(l.UnitPrice == 0 && ordered.Where(o => o.Paid && o.VariantId == l.VariantId).Sum(o => o.Qty) >= l.Qty)) priceOverridden = true;
            // The weight on a scale label is rounded to the gram, so the two may differ by half a gram's worth and no more.
            if (l.LabelTotal is { } label && (!v.Product.SoldByWeight || Math.Abs(label - Pricing.LineGross(l.UnitPrice, l.Qty)) > l.UnitPrice / 2000 + 1)) priceOverridden = true;
        }
        if ((priceOverridden || taxRemoved) && !await Allowed(Perm.Price, user, till, x.Approvals, soldAt)) flags.Add(priceOverridden ? "price" : "tax");
        // A customer's usual discount needs nobody's approval.
        if ((x.CartDiscountBp > (customer?.DiscountBp ?? 0) || x.CartDiscountAmount > 0 || x.Lines.Any(l => l.DiscountBp > 0 || l.DiscountAmount > 0))
            && !await Allowed(Perm.Discount, user, till, x.Approvals, soldAt)) flags.Add("discount");

        var businessDate = store.DateAt(soldAt);
        var check = Pricing.Price(new PriceInput(
            [.. x.Lines.Select(l => new PriceLine(l.VariantId, variants[l.VariantId].Product!.CategoryId, l.Qty, l.UnitPrice, l.TaxBp, l.DiscountBp, l.DiscountAmount, l.LabelTotal))],
            [.. (await db.Promotions.AsNoTracking().Where(p => p.Active).ToListAsync()).Select(ToPromo)],
            store.Id, businessDate, store.PricesIncludeTax, x.Coupon, x.CartDiscountBp, x.CartDiscountAmount));
        if (check.Total != x.Total || check.Tax != x.Tax) flags.Add("totals");

        var sale = new Sale
        {
            Id = x.Id, StoreId = store.Id, TillId = till.Id, ShiftId = shift.Id, ReceiptNo = x.ReceiptNo, SoldAt = soldAt, BusinessDate = businessDate,
            UserId = user.Id, CustomerId = customer?.Id, Coupon = Clip(x.Coupon, 40), Gross = x.Gross, Discount = x.Discount, Tax = x.Tax, Total = x.Total,
            Rounding = x.Rounding, MadeOffline = x.Offline, ReceivedAt = Now, ShipTo = Clip(x.ShipTo, 400), Note = Clip(x.Note, 400), BillTo = customer is null ? "" : AddressOf(customer),
        };
        foreach (var o in ordered) { o.Status = "filled"; o.DoneAt = Now; }

        // An empty shelf with a case behind it: the case is opened first.
        var opened = new HashSet<Guid>();
        foreach (var part in (await Parts(x.Lines)).GroupBy(p => p.VariantId))
            opened.UnionWith(await stock.OpenCases(store.Id, part.Key, part.Sum(p => p.Qty), sale.Id, user.Id, soldAt));
        if (opened.Count > 0)
        {
            await db.SaveChangesAsync();
            foreach (var part in opened) await rfid.Settle(store.Id, part);
        }

        var no = 0;
        var mayOversell = await Allowed(Perm.Oversell, user, till, x.Approvals, soldAt) || await settings.Get("stock.oversell") == "allow";
        foreach (var l in x.Lines)
        {
            var v = variants[l.VariantId];
            long cost = 0;
            var epcs = Epc.CleanAll(l.Epcs);
            foreach (var (partId, partQty) in await stock.Contents(l.VariantId, l.Qty))
            {
                var level = await stock.Level(store.Id, partId);
                if (level.OnHand < partQty && !mayOversell) flags.Add("stock");
                if (await OnlyExpiredLeft(store.Id, partId, businessDate)) flags.Add("expired");
                cost += StockService.Value(partQty, await stock.Move(store.Id, partId, -partQty, "sale", sale.Id, user.Id, at: soldAt, read: partId == l.VariantId ? await rfid.Dates(epcs, partId) : null));
            }
            var serials = new List<string>();
            if (v.Product!.Serialized && epcs.Count * 1000L != l.Qty) flags.Add("serial");
            foreach (var epc in epcs)
            {
                var tag = await db.RfidTags.FindAsync(epc);
                await rfid.StillHere(tag);
                if (tag is null || tag.VariantId != l.VariantId || tag.StoreId != store.Id || tag.Status is not ("in-stock" or "missing"))
                {
                    flags.Add("rfid");
                    if (tag is null || tag.Status is not ("in-stock" or "missing")) continue;
                }
                if (tag.Serial != "") serials.Add(tag.Serial);
                if (tag.Expires < businessDate) flags.Add("expired");
                tag.Status = "sold"; tag.SaleId = sale.Id; tag.LastSeenAt = soldAt; tag.ClaimedBy = null; tag.ClaimExpires = null;
            }
            sale.Lines.Add(new SaleLine
            {
                Id = l.Id, SaleId = sale.Id, LineNo = ++no, VariantId = l.VariantId, Description = Describe(v), Qty = l.Qty, UnitPrice = l.UnitPrice,
                Discount = l.Discount, DiscountName = Clip(l.DiscountName, 120), TaxBp = l.TaxBp, Tax = l.Tax, Total = l.Total, Cost = cost, Epcs = string.Join(',', epcs), Serials = string.Join(", ", serials), LabelTotal = l.LabelTotal,
                Commission = Earned(v, l.Total - l.Tax, cost, l.Qty),
            });
            sale.Cost += cost;
        }
        // Sold by stock code or barcode: the EPCs next in line go with the pieces, so the EPCs always match the stock.
        // Only now, when every EPC that was read has been taken, or one of those could be picked here.
        foreach (var line in sale.Lines)
            foreach (var (partId, partQty) in await stock.Contents(line.VariantId, line.Qty))
            {
                var read = partId == line.VariantId && line.Epcs != "" ? line.Epcs.Count(c => c == ',') + 1 : 0;
                var unread = (int)Math.Min(partQty / 1000 - read, RfidService.MostAtOnce);
                if (unread <= 0 || !RfidService.EachHasEpc((await db.Variants.Include(p => p.Product).FirstAsync(p => p.Id == partId)).Product!)) continue;
                var taken = await rfid.Take(store.Id, partId, unread);
                foreach (var tag in taken) { tag.Status = "sold"; tag.SaleId = sale.Id; tag.Guessed = true; tag.ClaimedBy = null; tag.ClaimExpires = null; }
                line.Epcs = string.Join(',', taken.Select(t => t.Epc).Prepend(line.Epcs).Where(e => e != ""));
                // All that is left has real tags on it, so the piece sold had one too and nobody read it.
                if (taken.Count < unread && await db.RfidTags.AnyAsync(t => t.VariantId == partId && t.StoreId == store.Id && (t.Status == "in-stock" || t.Status == "missing") && (!t.Made || t.LastSeenAt != null))) flags.Add("untagged");
            }
        foreach (var p in x.Payments)
            sale.Payments.Add(new Payment { SaleId = sale.Id, Method = p.Method, Amount = p.Amount, Reference = Clip(p.Reference, 60), Card = p.Method == "card" && Cards.Contains(p.Card) ? p.Card! : "" });

        sale.OnAccount = sale.Payments.Where(p => p.Method == "account").Sum(p => p.Amount);
        if (customer is not null) await Remember(customer, sale, flags);
        sale.Flags = string.Join(',', flags);
        till.LastSaleAt = Now;
        db.Sales.Add(sale);
        await db.SaveChangesAsync();
        if (flags.Count > 0) await audit.Write("sale.flagged", sale.ReceiptNo, sale.Flags, store.Id, user);
        return new(x.Id, "done", Flags: sale.Flags);
    }

    private async Task<List<(Guid VariantId, long Qty)>> Parts(SaleLineIn[] lines)
    {
        var all = new List<(Guid, long)>();
        foreach (var l in lines) all.AddRange(await stock.Contents(l.VariantId, l.Qty));
        return all;
    }

    /// <summary>What the salesperson earns: an amount on each, or a part of the price or of the profit, up to a limit.</summary>
    public static long Earned(Variant v, long net, long cost, long qty)
    {
        var earned = v.CommissionType switch
        {
            "fixed" => Pricing.LineGross(v.Commission, qty),
            "price" => Pricing.DivRound((Int128)net * v.Commission, 10000),
            "profit" => Pricing.DivRound((Int128)Math.Max(0, net - cost) * v.Commission, 10000),
            _ => 0,
        };
        return v.CommissionType is "price" or "profit" && v.MaxCommission > 0 ? Math.Min(earned, Pricing.LineGross(v.MaxCommission, qty)) : earned;
    }

    /// <summary>Name and address, a line each, as they go on an invoice.</summary>
    public static string AddressOf(Party p)
    {
        string Row(string gap, params string[] parts) => string.Join(gap, parts.Where(x => x != ""));
        return Clip(string.Join('\n', new[] { p.Name, p.Company == p.Name ? "" : p.Company, p.Address1, p.Address2, Row(" ", Row(", ", p.City, p.State), p.Zip), p.Country }.Where(x => x != "")), 400);
    }

    private async Task Remember(Customer c, Sale sale, SortedSet<string> flags)
    {
        if (c.LastPurchase is null || c.LastPurchase < sale.BusinessDate) c.LastPurchase = sale.BusinessDate;
        var onAccount = sale.Payments.Where(p => p.Method == "account").Sum(p => p.Amount);
        var redeemed = sale.Payments.Where(p => p.Method == "points").Sum(p => p.Amount);
        var value = Math.Max(1, await settings.Number("loyalty.pointValue"));
        var per100 = await settings.Number("loyalty.pointsPer100");
        var used = Pricing.DivRound(redeemed, value);
        // Points are earned on what was really paid, not on the part paid with points.
        var earned = c.Active ? Math.Max(0, sale.Total - redeemed) / 10000 * per100 : 0;
        if (onAccount > 0 && c.Balance + onAccount > c.CreditLimit) flags.Add("credit");
        if (used > c.Points) flags.Add("points");
        if (onAccount == 0 && used == 0 && earned == 0) return;
        c.Balance += onAccount;
        sale.Due = Math.Clamp(c.Balance, 0, onAccount); // credit from an earlier return pays for a part of it at once
        c.Points += earned - used;
        db.CustomerEntries.Add(new CustomerEntry { CustomerId = c.Id, Kind = "sale", Amount = onAccount, Points = earned - used, Note = sale.ReceiptNo, RefId = sale.Id, At = sale.SoldAt, UserId = sale.UserId });
    }

    /// <summary>A scale label already says what the line costs. Whether it fits the weight is checked later.</summary>
    private static long Gross(SaleLineIn l) => l.LabelTotal ?? Pricing.LineGross(l.UnitPrice, l.Qty);

    private static void CheckSums(SaleIn x, Store store)
    {
        if (x.Id == Guid.Empty || x.Lines is not { Length: > 0 and <= 500 }) throw Bad("sale.empty", "A sale needs between 1 and 500 lines.");
        if (x.Lines.Select(l => l.Id).Distinct().Count() != x.Lines.Length || x.Lines.Any(l => l.Id == Guid.Empty)) throw Bad("sale.lines", "Two lines share the same id.");
        if (x.Payments is null || x.Payments.Length > 10) throw Bad("sale.payments", "The payments are not valid.");
        const long most = 1_000_000_000_00;
        foreach (var l in x.Lines)
        {
            if (l.Qty is <= 0 or > 1_000_000_000 || l.UnitPrice is < 0 or > most || l.TaxBp is < 0 or > 10000 || l.DiscountBp is < 0 or > 10000 || l.DiscountAmount is < 0 or > most || l.LabelTotal is < 0 or > most)
                throw Bad("sale.line", "A line has an impossible quantity, price or discount.");
            var net = Gross(l) - l.Discount;
            var tax = store.PricesIncludeTax ? Pricing.DivRound((Int128)net * l.TaxBp, 10000 + l.TaxBp) : Pricing.DivRound((Int128)net * l.TaxBp, 10000);
            if (l.Discount < 0 || net < 0 || l.Tax != tax || l.Total != (store.PricesIncludeTax ? net : net + tax))
                throw Bad("sale.sums", "A line on this sale does not add up.");
        }
        if (x.Gross != x.Lines.Sum(Gross) || x.Discount != x.Lines.Sum(l => l.Discount)
            || x.Tax != x.Lines.Sum(l => l.Tax) || x.Total != x.Lines.Sum(l => l.Total))
            throw Bad("sale.sums", "This sale does not add up.");
        if (x.Payments.Any(p => !Methods.Contains(p.Method) || p.Amount <= 0)) throw Bad("sale.payments", "A payment is not valid.");
        if (x.Payments.Sum(p => p.Amount) != x.Total + x.Rounding) throw Bad("sale.payments", "The payments do not match the total.");
        if (Math.Abs(x.Rounding) * 2 > store.CashRounding) throw Bad("sale.rounding", "The cash rounding is not valid.");
        if (x.CustomerId is null && x.Payments.Any(p => p.Method is "account" or "points")) throw Bad("customer.needed", "Choose a customer to use credit or points.");
    }

    private async Task TakeReceiptNumber(string receiptNo, Store store, Till till)
    {
        var start = $"{store.Code}-{till.Number}-";
        if (!receiptNo.StartsWith(start, StringComparison.Ordinal) || !long.TryParse(receiptNo[start.Length..], out var seq) || seq <= 0 || receiptNo != ReceiptNo(store, till, seq))
            throw Bad("receipt.number", "The receipt number does not belong to this till.");
        if (await db.Sales.AnyAsync(s => s.ReceiptNo == receiptNo)) throw Bad("receipt.used", $"Receipt {receiptNo} already exists.");
        till.LastReceiptSeq = Math.Max(till.LastReceiptSeq, seq);
    }

    public static string ReceiptNo(Store s, Till t, long seq) => $"{s.Code}-{t.Number}-{seq:000000}";

    private async Task<Dictionary<(Guid, int), long>> PricesAt(List<Guid> ids, DateTime at) =>
        (await db.PriceChanges.AsNoTracking().Where(p => ids.Contains(p.VariantId) && p.At <= at).ToListAsync())
            .GroupBy(p => (p.VariantId, p.Level)).ToDictionary(g => g.Key, g => g.OrderByDescending(p => p.At).First().Price);

    private async Task<bool> OnlyExpiredLeft(Guid storeId, Guid variantId, DateOnly today)
    {
        var batches = await db.Batches.Where(b => b.StoreId == storeId && b.VariantId == variantId && b.Remaining > 0).ToListAsync();
        return batches.Count > 0 && batches.All(b => b.Expires < today);
    }

    public static PricePromo ToPromo(Promotion p) => new(p.Id, p.Name, p.Kind, p.Scope, p.ScopeId, p.PercentBp, p.Amount, p.BuyQty, p.GetQty,
        p.MinSpend, p.Coupon, p.FromDate, p.ToDate, p.Days, p.StoreId);

    public static string Describe(Variant v) => v.Label == "" ? v.Product!.Name : $"{v.Product!.Name}, {v.Label}";

    // ---------- returns ----------

    public async Task<object> Return(ReturnIn x, Till till)
    {
        if (await db.Sales.AsNoTracking().FirstOrDefaultAsync(s => s.Id == x.Id) is { } done) return new { done.Id, done.ReceiptNo, done.Total, done.Rounding };
        var store = await db.Stores.FirstAsync(s => s.Id == till.StoreId);
        var user = me.User!;
        var original = await db.Sales.Include(s => s.Lines).Include(s => s.Payments).FirstOrDefaultAsync(s => s.Id == x.SaleId && s.Kind == "sale") ?? throw Refuse.NotFound("That receipt");
        if (original.Voided) throw new Refuse("sale.voided", "That sale was voided, so there is nothing to return.");
        if (x.Lines is not { Length: > 0 }) throw new Refuse("return.empty", "Choose what is being returned.");
        if (string.IsNullOrWhiteSpace(x.Reason)) throw new Refuse("return.reason", "Say why it is being returned.");
        if (x.Lines.Select(l => l.LineId).Distinct().Count() != x.Lines.Length) throw new Refuse("return.lines", "A line is listed twice.");

        var ret = new Sale
        {
            Id = x.Id, Kind = "return", OriginalSaleId = original.Id, StoreId = store.Id, TillId = till.Id, SoldAt = Now, BusinessDate = store.DateAt(Now),
            UserId = user.Id, CustomerId = original.CustomerId, ReceivedAt = Now, Coupon = null, VoidReason = "", Flags = "",
        };
        foreach (var l in x.Lines)
        {
            var o = original.Lines.FirstOrDefault(o => o.Id == l.LineId) ?? throw Refuse.NotFound("That line");
            if (l.Qty <= 0 || l.Qty > o.Qty - o.Returned) throw new Refuse("return.quantity", $"Only {Money.ShowQty(o.Qty - o.Returned)} of {o.Description} can still be returned.");
            long Part(long amount) => Pricing.Share(amount, o.Qty, o.Returned, l.Qty);
            var total = Part(o.Total);
            var tax = Part(o.Tax);
            var discount = Part(o.Discount);
            var net = store.PricesIncludeTax ? total : total - tax;
            ret.Lines.Add(new SaleLine
            {
                SaleId = ret.Id, LineNo = ret.Lines.Count + 1, VariantId = o.VariantId, OriginalLineId = o.Id, Description = o.Description, Qty = -l.Qty, UnitPrice = o.UnitPrice,
                Discount = -discount, DiscountName = o.DiscountName, TaxBp = o.TaxBp, Tax = -tax, Total = -total, Cost = l.Restock ? -Part(o.Cost) : 0,
                Epcs = string.Join(',', Epc.CleanAll(l.Epcs)), Commission = -Part(o.Commission),
            });
            ret.Gross -= net + discount;
        }
        ret.Discount = ret.Lines.Sum(l => l.Discount); ret.Tax = ret.Lines.Sum(l => l.Tax); ret.Total = ret.Lines.Sum(l => l.Total); ret.Cost = ret.Lines.Sum(l => l.Cost);

        // Credit and points go back where they came from first. Otherwise a return would turn them into cash.
        var earlier = await db.Sales.Where(s => s.OriginalSaleId == original.Id && !s.Voided).SelectMany(s => s.Payments).ToListAsync();
        var left = -ret.Total;
        foreach (var m in (string[])["account", "points"])
        {
            var room = original.Payments.Where(p => p.Method == m).Sum(p => p.Amount) + earlier.Where(p => p.Method == m).Sum(p => p.Amount);
            var part = Math.Min(left, Math.Max(0, room));
            if (part > 0) { ret.Payments.Add(new Payment { SaleId = ret.Id, Method = m, Amount = -part }); left -= part; }
        }
        if (left > 0)
        {
            if (x.Method is not ("cash" or "card" or "wallet" or "cheque")) throw new Refuse("return.method", "Choose how to give the money back.");
            if (x.Method != "cash" && original.Payments.All(p => p.Method != x.Method)) throw new Refuse("return.method", "Refund to a card, wallet or cheque only if that is how it was paid.");
            if (x.Method == "cash") { ret.Rounding = -Pricing.CashRounding(left, store.CashRounding); left -= ret.Rounding; }
            if (left > 0) ret.Payments.Add(new Payment { SaleId = ret.Id, Method = x.Method, Amount = -left });
        }
        if (x.Preview) return new { Lines = ret.Lines.Select(l => new { l.OriginalLineId, l.Total }), Total = -ret.Total, Payments = ret.Payments.Select(p => new { p.Method, Amount = -p.Amount }) };

        if (!await Allowed(Perm.Return, user, till, x.Approvals, Now)) throw new Refuse("approval.needed", "A supervisor must approve this return.", 428);
        var shift = await db.Shifts.FirstOrDefaultAsync(s => s.Id == x.ShiftId && s.TillId == till.Id && s.ClosedAt == null) ?? throw new Refuse("shift.unknown", "Open a shift before taking a return.");
        ret.ShiftId = shift.Id;
        await TakeReceiptNumber(x.ReceiptNo, store, till);
        ret.ReceiptNo = x.ReceiptNo;

        foreach (var l in x.Lines)
        {
            var o = original.Lines.First(o => o.Id == l.LineId);
            o.Returned += l.Qty;
            if (l.Restock)
                foreach (var (partId, partQty) in await stock.Contents(o.VariantId, l.Qty))
                    await stock.Move(store.Id, partId, partQty, "return", ret.Id, user.Id, Clip(x.Reason, 200));
            foreach (var epc in Epc.CleanAll(l.Epcs))
                if (await db.RfidTags.FindAsync(epc) is { } tag && tag.SaleId == original.Id)
                { if (l.Restock) await stock.BackToBatch(tag); tag.Status = l.Restock ? "in-stock" : "retired"; tag.StoreId = store.Id; tag.SaleId = null; tag.Guessed = false; tag.LastSeenAt = Now; }
            // Pieces that were sold without being read come back the same way: their EPCs are in stock again.
            await db.SaveChangesAsync();
            foreach (var (partId, partQty) in await stock.Contents(o.VariantId, l.Qty))
            {
                var n = (int)Math.Min(partQty / 1000 - (partId == o.VariantId ? Epc.CleanAll(l.Epcs).Count : 0), RfidService.MostAtOnce);
                if (n > 0)
                    foreach (var tag in await db.RfidTags.Where(t => t.SaleId == original.Id && t.VariantId == partId && t.Guessed).OrderBy(t => t.Epc).Take(n).ToListAsync())
                    { if (l.Restock) await stock.BackToBatch(tag); tag.Status = l.Restock ? "in-stock" : "retired"; tag.StoreId = store.Id; tag.SaleId = null; tag.Guessed = false; }
                if (l.Restock) await rfid.Settle(store.Id, partId);
            }
        }

        if (original.CustomerId is { } cid && await db.Customers.FindAsync(cid) is { } c)
        {
            var credit = ret.Payments.Where(p => p.Method == "account").Sum(p => p.Amount);
            var value = Math.Max(1, await settings.Number("loyalty.pointValue"));
            var back = Pricing.DivRound(-ret.Payments.Where(p => p.Method == "points").Sum(p => p.Amount), value);
            // Take back points at the rate they were earned, whatever the rate is today.
            var net = await db.CustomerEntries.Where(e => e.RefId == original.Id && e.Kind == "sale").SumAsync(e => e.Points);
            var earned = net + Pricing.DivRound(original.Payments.Where(p => p.Method == "points").Sum(p => p.Amount), value);
            var returnedBefore = earlier.Sum(p => -p.Amount);
            var claw = original.Total == 0 ? 0 : Pricing.Share(earned, original.Total, Math.Min(returnedBefore, original.Total), Math.Min(-ret.Total, original.Total - Math.Min(returnedBefore, original.Total)));
            if (credit != 0 || back != 0 || claw != 0)
            {
                c.Balance += credit; c.Points += back - claw;
                if (credit < 0) await InvoiceService.TakeOff(db, c.Id, -credit, original, charges: false);
                db.CustomerEntries.Add(new CustomerEntry { CustomerId = c.Id, Kind = "return", Amount = credit, Points = back - claw, Note = ret.ReceiptNo, RefId = ret.Id, At = Now, UserId = user.Id });
            }
        }
        ret.VoidReason = Clip(x.Reason, 200);
        db.Sales.Add(ret);
        await db.SaveChangesAsync();
        await audit.Write("sale.return", ret.ReceiptNo, $"{Money.Show(-ret.Total)} from {original.ReceiptNo}: {Clip(x.Reason, 200)}", store.Id);
        return new { ret.Id, ret.ReceiptNo, ret.Total, ret.Rounding, Payments = ret.Payments.Select(p => new { p.Method, p.Amount }) };
    }

    /// <summary>Cancels a sale from the shift that is still open. The sale stays on record, marked void.</summary>
    public async Task Void(Guid saleId, string reason, ApprovalIn[]? approvals, Till till)
    {
        var user = me.User!;
        var s = await db.Sales.Include(x => x.Lines).Include(x => x.Payments).FirstOrDefaultAsync(x => x.Id == saleId && x.TillId == till.Id) ?? throw Refuse.NotFound("That sale");
        if (s.Voided) return;
        if (string.IsNullOrWhiteSpace(reason)) throw new Refuse("void.reason", "Say why the sale is being voided.");
        if (s.Kind != "sale" || await db.Sales.AnyAsync(r => r.OriginalSaleId == s.Id && !r.Voided)) throw new Refuse("void.returned", "A sale with a return, or a return itself, cannot be voided.");
        if (!await db.Shifts.AnyAsync(x => x.Id == s.ShiftId && x.ClosedAt == null)) throw new Refuse("void.closed", "That shift is closed and its cash counted. Take a return instead.");
        if (!await Allowed(Perm.Void, user, till, approvals, Now)) throw new Refuse("approval.needed", "A supervisor must approve this.", 428);
        await Cancel(s, reason, user);
    }

    /// <summary>Voids an invoice from the office, also after its shift was closed. Only when no money came in for it, so no drawer and no account changes.</summary>
    public async Task VoidInvoice(Guid id, string reason)
    {
        var s = await db.Sales.Include(x => x.Lines).Include(x => x.Payments).FirstAsync(x => x.Id == id);
        if (string.IsNullOrWhiteSpace(reason)) throw new Refuse("void.reason", "Type a reason.");
        if (await db.Sales.AnyAsync(r => r.OriginalSaleId == s.Id && !r.Voided)) throw new Refuse("void.returned", "Something from it was returned. Return the rest at a till.");
        if (s.Payments.Any(p => p.Method != "account")) throw new Refuse("void.paid", "A part of it was paid at the till. Take a return at a till instead.");
        if (await db.InvoicePayments.Where(p => p.SaleId == id && p.Kind != "charge").SumAsync(p => p.Amount + p.Charge) > 0) throw new Refuse("void.refund", "Something was paid on it. Refund the payment first.");
        await Cancel(s, reason, me.User!);
    }

    private async Task Cancel(Sale s, string reason, User user)
    {
        s.Voided = true; s.VoidedAt = Now; s.VoidedBy = user.Id; s.VoidReason = Clip(reason, 200);
        var parts = new List<Guid>();
        foreach (var l in s.Lines)
            foreach (var (partId, partQty) in await stock.Contents(l.VariantId, l.Qty))
            {
                await stock.Move(s.StoreId, partId, partQty, "void", s.Id, user.Id, s.VoidReason);
                parts.Add(partId);
            }
        foreach (var tag in await db.RfidTags.Where(t => t.SaleId == s.Id).ToListAsync()) { await stock.BackToBatch(tag); tag.Status = "in-stock"; tag.SaleId = null; tag.Guessed = false; }
        foreach (var partId in parts.Distinct()) await rfid.Settle(s.StoreId, partId);
        foreach (var e in await db.CustomerEntries.AsNoTracking().Where(e => e.RefId == s.Id && e.Kind == "sale").ToListAsync())
        {
            var c = (await db.Customers.FindAsync(e.CustomerId))!;
            var paid = s.OnAccount - s.Due;
            c.Balance -= e.Amount + s.Penalty; c.Points -= e.Points;
            db.CustomerEntries.Add(new CustomerEntry { CustomerId = c.Id, Kind = "void", Amount = -e.Amount - s.Penalty, Points = -e.Points, Note = s.ReceiptNo, RefId = s.Id, At = Now, UserId = user.Id });
            s.Due = 0; s.Penalty = 0;
            if (paid > 0) await InvoiceService.TakeOff(db, c.Id, paid, charges: false); // what was paid on it goes to their other invoices
        }
        await db.SaveChangesAsync();
        await audit.Write("sale.void", s.ReceiptNo, $"{Money.Show(s.Total)}: {s.VoidReason}", s.StoreId);
    }

    // ---------- shared ----------

    private async Task<User> Staff(Guid id, Till till)
    {
        var u = await db.Users.Include(u => u.Role).FirstOrDefaultAsync(u => u.Id == id);
        return u is null || (u.StoreId is { } s && s != till.StoreId) ? throw Bad("staff.unknown", "That person does not work at this store.") : u;
    }

    /// <summary>True when the person may do this themselves, or a supervisor approved it at this till.</summary>
    private async Task<bool> Allowed(string perm, User user, Till till, ApprovalIn[]? approvals, DateTime at)
    {
        if (user.Role!.PermissionSet().Contains(perm)) return true;
        foreach (var a in (approvals ?? []).Where(a => a.Permission == perm && !string.IsNullOrEmpty(a.Token)))
        {
            var hash = Secrets.HashToken(a.Token!);
            var row = await db.Approvals.FirstOrDefaultAsync(p => p.TokenHash == hash && p.TillId == till.Id && p.Permission == perm && !p.Used);
            if (row is null || row.ExpiresAt < at) continue;
            row.Used = true;
            await audit.Write("approval.used", perm, $"For {user.UserName}", till.StoreId, await db.Users.FindAsync(row.UserId));
            return true;
        }
        return false;
    }

    private DateTime SaneTime(DateTime t)
    {
        var utc = t.Kind == DateTimeKind.Utc ? t : t.ToUniversalTime();
        return utc > Now.AddMinutes(10) || utc < Now.AddDays(-31) ? Now : utc;
    }

    public static string Clip(string? s, int max) => (s ?? "").Trim() is var t && t.Length > max ? t[..max] : t;
}

public static class Epc
{
    /// <summary>A tag id as upper-case hex, 24 to 96 characters, or null when it is not one.</summary>
    public static string? Clean(string? raw)
    {
        var s = new string([.. (raw ?? "").Where(c => c is not (' ' or '-' or ':'))]).ToUpperInvariant();
        return s.Length is >= 24 and <= 96 && s.Length % 4 == 0 && s.All(char.IsAsciiHexDigitUpper) ? s : null;
    }

    public static List<string> CleanAll(string[]? raw) => [.. (raw ?? []).Take(2000).Select(Clean).OfType<string>().Distinct()];
}
