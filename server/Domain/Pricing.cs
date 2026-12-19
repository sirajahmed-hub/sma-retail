namespace SmaRetail.Domain;

// The one place a cart is added up. web/src/lib/pricing.ts is the same algorithm for the till,
// and shared/pricing-cases.json is run against both, so the two can never drift apart.

public record PriceLine(Guid VariantId, Guid CategoryId, long Qty, long UnitPrice, int TaxBp, int DiscountBp = 0, long DiscountAmount = 0, long? LabelTotal = null);

public record PricePromo(Guid Id, string Name, string Kind, string Scope, Guid? ScopeId, int PercentBp, long Amount,
    int BuyQty, int GetQty, long MinSpend, string? Coupon, DateOnly? FromDate, DateOnly? ToDate, int Days, Guid? StoreId);

public record PriceInput(IReadOnlyList<PriceLine> Lines, IReadOnlyList<PricePromo> Promos, Guid StoreId, DateOnly Date,
    bool PricesIncludeTax, string? Coupon = null, int CartDiscountBp = 0, long CartDiscountAmount = 0);

public record PricedLine(long Gross, long Discount, string DiscountName, long Tax, long Total);

public record PriceResult(IReadOnlyList<PricedLine> Lines, long Gross, long Discount, long Tax, long Total);

public static class Pricing
{
    /// <summary>Divide and round half away from zero.</summary>
    public static long DivRound(Int128 a, Int128 b)
    {
        if (b < 0) { a = -a; b = -b; }
        var half = b / 2;
        return (long)(a >= 0 ? (a + half) / b : -((-a + half) / b));
    }

    public static long LineGross(long unitPrice, long qty) => DivRound((Int128)unitPrice * qty, 1000);

    /// <summary>What is left of a price once the tax inside it is taken out.</summary>
    public static long WithoutTax(long price, int taxBp) => DivRound((Int128)price * 10000, 10000 + taxBp);

    /// <summary>Cash is paid in whole coins. Returns the amount to add to the total.</summary>
    public static long CashRounding(long amount, long step) =>
        step <= 1 ? 0 : DivRound(amount, step) * step - amount;

    /// <summary>The refund for returning part of a line. Any series of part-returns adds up to exactly the whole.</summary>
    public static long Share(long amount, long qty, long alreadyReturned, long returningNow) =>
        DivRound((Int128)amount * (alreadyReturned + returningNow), qty) - DivRound((Int128)amount * alreadyReturned, qty);

    public static bool Applies(PricePromo p, PriceInput i) =>
        (p.StoreId is null || p.StoreId == i.StoreId)
        && (p.FromDate is null || p.FromDate <= i.Date)
        && (p.ToDate is null || p.ToDate >= i.Date)
        && (p.Days & (1 << (int)i.Date.DayOfWeek)) != 0
        && (string.IsNullOrEmpty(p.Coupon) || string.Equals(p.Coupon, i.Coupon?.Trim(), StringComparison.OrdinalIgnoreCase));

    private static bool InScope(PricePromo p, PriceLine l) => p.Scope switch
    {
        "all" => true,
        "category" => p.ScopeId == l.CategoryId,
        "variant" => p.ScopeId == l.VariantId,
        _ => false,
    };

    public static PriceResult Price(PriceInput input)
    {
        var lines = input.Lines;
        var n = lines.Count;
        var gross = new long[n];
        var disc = new long[n];
        var name = new string[n];
        for (var i = 0; i < n; i++)
        {
            var l = lines[i];
            // A scale label already says what the customer pays. The weight comes from it, not the other way round.
            gross[i] = l.LabelTotal ?? LineGross(l.UnitPrice, l.Qty);
            var manual = Math.Max(l.DiscountAmount, DivRound((Int128)gross[i] * l.DiscountBp, 10000));
            disc[i] = Math.Clamp(manual, 0, gross[i]);
            name[i] = disc[i] > 0 ? "Discount" : "";
        }

        var promos = input.Promos.Where(p => Applies(p, input))
            .OrderBy(p => p.Id.ToString("D"), StringComparer.Ordinal).ToList();

        // Line offers do not add up: each line gets whichever single offer is best for the customer.
        foreach (var p in promos)
        {
            var offer = new long[n];
            if (p.Kind is "percent")
                for (var i = 0; i < n; i++) { if (InScope(p, lines[i])) offer[i] = DivRound((Int128)gross[i] * p.PercentBp, 10000); }
            else if (p.Kind is "amount")
                for (var i = 0; i < n; i++) { if (InScope(p, lines[i])) offer[i] = DivRound((Int128)p.Amount * lines[i].Qty, 1000); }
            else if (p.Kind is "price") // a sale price: whatever is above it comes off
                for (var i = 0; i < n; i++) { if (InScope(p, lines[i])) offer[i] = Math.Max(0, gross[i] - LineGross(p.Amount, lines[i].Qty)); }
            else if (p.Kind is "bxgy" && p.BuyQty > 0 && p.GetQty > 0)
            {
                // Dearest units are paid for, the cheapest in each group are free.
                var units = new List<(long Price, int Line)>();
                for (var i = 0; i < n; i++)
                    if (InScope(p, lines[i]))
                        for (long u = 0; u < Math.Min(lines[i].Qty / 1000, 1000); u++) units.Add((lines[i].UnitPrice, i));
                units.Sort((a, b) => a.Price != b.Price ? b.Price.CompareTo(a.Price) : a.Line.CompareTo(b.Line));
                var group = p.BuyQty + p.GetQty;
                for (var g = 0; g + group <= units.Count; g += group)
                    for (var k = g + p.BuyQty; k < g + group; k++) offer[units[k].Line] += units[k].Price;
            }
            for (var i = 0; i < n; i++)
            {
                var capped = Math.Min(offer[i], gross[i]);
                if (capped > disc[i]) { disc[i] = capped; name[i] = p.Name; }
            }
        }

        long net = 0;
        for (var i = 0; i < n; i++) net += gross[i] - disc[i];

        // One whole-cart discount: the better of the cashier's and any "spend over" offer.
        var cart = Math.Clamp(Math.Max(input.CartDiscountAmount, DivRound((Int128)net * input.CartDiscountBp, 10000)), 0, net);
        var cartName = "Discount";
        foreach (var p in promos.Where(p => p.Kind == "spend" && net >= p.MinSpend))
        {
            var off = Math.Min(net, Math.Max(p.Amount, DivRound((Int128)net * p.PercentBp, 10000)));
            if (off > cart) { cart = off; cartName = p.Name; }
        }
        if (cart > 0 && net > 0)
        {
            // Share it by line value. Leftover paisa go to the largest line.
            long given = 0;
            var largest = 0;
            for (var i = 0; i < n; i++) if (gross[i] - disc[i] > gross[largest] - disc[largest]) largest = i;
            var share = new long[n];
            for (var i = 0; i < n; i++) { share[i] = (long)((Int128)cart * (gross[i] - disc[i]) / net); given += share[i]; }
            share[largest] += cart - given;
            for (var i = 0; i < n; i++)
            {
                if (share[i] == 0) continue;
                disc[i] += share[i];
                name[i] = name[i] == "" || name[i] == cartName ? cartName : name[i] + " + " + cartName;
            }
        }

        var priced = new PricedLine[n];
        long tGross = 0, tDisc = 0, tTax = 0, tTotal = 0;
        for (var i = 0; i < n; i++)
        {
            var after = gross[i] - disc[i];
            // Rounded once per line, never on the running total.
            var tax = input.PricesIncludeTax
                ? DivRound((Int128)after * lines[i].TaxBp, 10000 + lines[i].TaxBp)
                : DivRound((Int128)after * lines[i].TaxBp, 10000);
            var total = input.PricesIncludeTax ? after : after + tax;
            priced[i] = new PricedLine(gross[i], disc[i], name[i], tax, total);
            tGross += gross[i]; tDisc += disc[i]; tTax += tax; tTotal += total;
        }
        return new PriceResult(priced, tGross, tDisc, tTax, tTotal);
    }
}
