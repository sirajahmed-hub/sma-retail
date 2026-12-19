using System.Text.Json;
using SmaRetail.Domain;

namespace SmaRetail.Tests;

public class PricingTests
{
    private record LineOut(long Discount, string DiscountName, long Tax, long Total);
    private record Case(string Name, PriceInput Input, long Total, long Tax, long Discount, LineOut[]? Lines);

    /// <summary>The same carts the till's copy is tested with. One paisa of difference fails.</summary>
    [Fact]
    public void The_server_and_the_till_agree_on_every_cart()
    {
        var cases = JsonSerializer.Deserialize<Case[]>(File.ReadAllText("pricing-cases.json"), JsonSerializerOptions.Web)!;
        Assert.True(cases.Length > 600);
        foreach (var c in cases)
        {
            var r = Pricing.Price(c.Input);
            Assert.True((r.Total, r.Tax, r.Discount) == (c.Total, c.Tax, c.Discount), $"{c.Name}: got {r.Total}/{r.Tax}/{r.Discount}, expected {c.Total}/{c.Tax}/{c.Discount}");
            if (c.Lines is not null) Assert.Equal(c.Lines, r.Lines.Select(l => new LineOut(l.Discount, l.DiscountName, l.Tax, l.Total)));
        }
    }

    [Fact]
    public void Returning_a_line_bit_by_bit_gives_back_exactly_what_was_paid()
    {
        var rnd = new Random(7);
        for (var n = 0; n < 2000; n++)
        {
            long qty = rnd.Next(1, 20) * 1000, amount = rnd.Next(0, 1_000_000), done = 0, back = 0;
            while (done < qty)
            {
                var part = Math.Min(qty - done, rnd.Next(1, 4000));
                var share = Pricing.Share(amount, qty, done, part);
                Assert.True(share >= 0);
                back += share; done += part;
            }
            Assert.Equal(amount, back);
        }
    }
}
