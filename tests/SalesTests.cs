using System.Text.Json.Nodes;

namespace SmaRetail.Tests;

[Collection("shop")]
public class SalesTests(Shop shop)
{
    private static string Status(JsonNode r) => $"{r["status"]} {r["code"]} {r["flags"]}".Trim();

    [Fact]
    public async Task A_sale_sent_twice_counts_once()
    {
        var t = await shop.OpenTill();
        var v = await shop.Product(stock: 10_000);
        var s = t.Sale([(v, 2000, 11800, 1800)]);
        Assert.Equal("done", Status(await t.Sync("sale", s)));
        Assert.Equal("done", Status(await t.Sync("sale", s)));
        Assert.Equal(8000, await shop.OnHand(v));
        Assert.Equal(1, await shop.Query<long>("SELECT count(*) FROM Sales WHERE Id = @i", ("@i", (Guid)s["id"]!)));
        Assert.Equal(1, await shop.Query<long>("SELECT count(*) FROM StockMoves WHERE RefId = @i", ("@i", (Guid)s["id"]!)));
    }

    [Fact]
    public async Task One_bad_sale_does_not_hold_up_the_rest()
    {
        var t = await shop.OpenTill();
        var v = await shop.Product(stock: 10_000);
        var good = t.Sale([(v, 1000, 11800, 1800)]);
        var bad = t.Sale([(v, 1000, 11800, 1800)]);
        bad["total"] = 1;
        var after = t.Sale([(v, 1000, 11800, 1800)]);
        var r = (await t.Http.Post("/till/sync", new { events = new[] { good, bad, after }.Select(data => new { type = "sale", data }) })).Ok()["results"].AsArray();
        Assert.Equal(["done", "refused sale.sums", "done"], r.Select(x => Status(x!)));
        Assert.Equal(8000, await shop.OnHand(v));
        Assert.Equal(1, await shop.Query<long>("SELECT count(*) FROM Audit WHERE Action = 'till.refused' AND Subject = @i", ("@i", ((Guid)bad["id"]!).ToString())));
    }

    [Fact]
    public async Task A_sale_that_cannot_be_real_is_refused()
    {
        var t = await shop.OpenTill();
        var other = await shop.OpenTill();
        var v = await shop.Product();
        async Task Refused(string code, Action<JsonObject> change)
        {
            var s = t.Sale([(v, 1000, 11800, 1800)]);
            change(s);
            Assert.Equal("refused " + code, Status(await t.Sync("sale", s)));
        }
        await Refused("sale.payments", s => s["payments"]![0]!["amount"] = 100);
        await Refused("sale.payments", s => s["payments"]![0]!["method"] = "promise");
        await Refused("sale.line", s => s["lines"]![0]!["qty"] = -1000);
        await Refused("sale.sums", s => s["lines"]![0]!["tax"] = 0);
        await Refused("sale.rounding", s => { s["rounding"] = -5000; s["payments"]![0]!["amount"] = 6800; });
        await Refused("product.unknown", s => s["lines"]![0]!["variantId"] = Guid.NewGuid());
        await Refused("receipt.number", s => s["receiptNo"] = "ISB-1-000001");
        await Refused("shift.unknown", s => s["shiftId"] = other.ShiftId);
        await Refused("customer.needed", s => s["payments"]![0]!["method"] = "account");
        await Refused("sale.empty", s => s["lines"] = new JsonArray());
        await Refused("event.invalid", s => s["lines"] = "x");
        var first = t.Sale([(v, 1000, 11800, 1800)]);
        await t.Sync("sale", first);
        await Refused("receipt.used", s => s["receiptNo"] = (string)first["receiptNo"]!);
    }

    [Fact]
    public async Task A_sale_that_looks_wrong_is_kept_and_marked_for_review()
    {
        var t = await shop.OpenTill();
        var v = await shop.Product(stock: 1000);
        Assert.Equal("done  price", Status(await t.Sync("sale", t.Sale([(v, 1000, 100, 1800)]))));
        Assert.Equal("done  stock", Status(await t.Sync("sale", t.Sale([(v, 1000, 11800, 1800)]))));
        Assert.Equal(-1000, await shop.OnHand(v)); // the goods have left; the books say so
        var w = await shop.Product();
        Assert.Equal("done  discount", Status(await t.Sync("sale", t.Sale([(w, 1000, 11800, 1800)], cartDiscountBp: 5000))));
        Assert.Equal("done  tax", Status(await t.Sync("sale", t.Sale([(w, 1000, 11800, 500)])))); // another rate
        Assert.Equal("done  tax", Status(await t.Sync("sale", t.Sale([(w, 1000, 10000, 0)])))); // the tax taken off
        var late = t.Sale([(w, 1000, 11800, 1800)], offline: true);
        late["soldAt"] = DateTime.UtcNow.AddYears(-3);
        Assert.Equal("done  time", Status(await t.Sync("sale", late)));
    }

    [Fact]
    public async Task An_approval_works_once_for_one_thing_at_one_till()
    {
        var t = await shop.OpenTill();
        var v = await shop.Product();
        var (_, code, pin) = await shop.TillPerson("Supervisor", shop.Lahore);
        var (_, cashier, cashierPin) = await shop.TillPerson("Cashier", shop.Lahore);
        (await t.Http.Post("/till/approve", new { staffCode = cashier, pin = cashierPin, permission = "discount" })).Is(403, "auth.denied");
        async Task<object[]> Approve(string permission)
        {
            var a = (await t.Http.Post("/till/approve", new { staffCode = code, pin, permission })).Ok();
            return [new { permission, token = (string)a["token"]!, userId = (Guid)a["userId"]! }];
        }
        var yes = await Approve("discount");
        Assert.Equal("done", Status(await t.Sync("sale", t.Sale([(v, 1000, 11800, 1800)], cartDiscountBp: 1000, approvals: yes))));
        Assert.Equal("done  discount", Status(await t.Sync("sale", t.Sale([(v, 1000, 11800, 1800)], cartDiscountBp: 1000, approvals: yes))));
        Assert.Equal("done  price", Status(await t.Sync("sale", t.Sale([(v, 1000, 5000, 1800)], approvals: await Approve("discount")))));
        var other = await shop.OpenTill();
        Assert.Equal("done  discount", Status(await other.Sync("sale", other.Sale([(v, 1000, 11800, 1800)], cartDiscountBp: 1000, approvals: await Approve("discount")))));
        // Saying "the supervisor agreed" with only their id, as an offline till does, is marked for review.
        Assert.Equal("done  discount", Status(await t.Sync("sale", t.Sale([(v, 1000, 11800, 1800)], cartDiscountBp: 1000, approvals: [new { permission = "discount", userId = Guid.NewGuid() }]))));
    }

    [Fact]
    public async Task A_price_changed_while_the_till_was_offline_is_not_held_against_the_cashier()
    {
        var t = await shop.OpenTill();
        var v = await shop.Product(price: 11800);
        var s = t.Sale([(v, 1000, 11800, 1800)], offline: true);
        shop.Clock.Forward(TimeSpan.FromMinutes(2));
        (await (await shop.OwnerNow()).Post("/prices", new { variantIds = new[] { v }, changeBp = 1000, roundTo = 1, apply = true })).Ok();
        Assert.Equal("done", Status(await t.Sync("sale", s)));
    }

    [Fact]
    public async Task A_return_gives_back_what_was_paid_and_no_more()
    {
        var t = await shop.OpenTill(role: "Supervisor");
        var v = await shop.Product(price: 9999, stock: 10_000);
        var s = t.Sale([(v, 3000, 9999, 1800)], method: "card");
        await t.Sync("sale", s);
        var line = (Guid)s["lines"]![0]!["id"]!;
        Task<Answer> Return(long qty, string method = "card", Guid? id = null) => t.Http.Post("/till/returns", new
        {
            id = id ?? Guid.NewGuid(), shiftId = t.ShiftId, saleId = (Guid)s["id"]!, receiptNo = t.NextReceipt(), method, reason = "Too small", lines = new[] { new { lineId = line, qty, restock = true } }, preview = false,
        });
        (await Return(1000, "wallet")).Is(400, "return.method"); // never to a method that was not used
        var first = Guid.NewGuid();
        Assert.Equal(-9999, (long)(await Return(1000, id: first)).Ok()["total"]!);
        (await Return(1000, id: first)).Ok(); // the same return again changes nothing
        Assert.Equal(8000, await shop.OnHand(v));
        (await Return(3000)).Is(400, "return.quantity");
        (await Return(2000)).Ok();
        (await Return(1000)).Is(400, "return.quantity");
        Assert.Equal(10_000, await shop.OnHand(v));
        Assert.Equal(0, await shop.Query<long>("SELECT sum(Total) FROM Sales WHERE Id = @i OR OriginalSaleId = @i", ("@i", (Guid)s["id"]!)));
        Assert.Equal(0, await shop.Query<long>("SELECT sum(Tax) FROM Sales WHERE Id = @i OR OriginalSaleId = @i", ("@i", (Guid)s["id"]!)));
    }

    [Fact]
    public async Task A_cashier_needs_a_supervisor_for_returns_and_voids()
    {
        var t = await shop.OpenTill();
        var v = await shop.Product();
        var s = t.Sale([(v, 1000, 11800, 1800)]);
        await t.Sync("sale", s);
        var ret = new { id = Guid.NewGuid(), shiftId = t.ShiftId, saleId = (Guid)s["id"]!, receiptNo = t.NextReceipt(), method = "cash", reason = "x", lines = new[] { new { lineId = (Guid)s["lines"]![0]!["id"]!, qty = 1000, restock = true } }, preview = false };
        (await t.Http.Post("/till/returns", ret)).Is(428, "approval.needed");
        var path = $"/till/sales/{(Guid)s["id"]!}/void";
        (await t.Http.Post(path, new { reason = "Mistake" })).Is(428, "approval.needed");
        (await t.Http.Post(path, new { reason = "Mistake", approvals = new[] { new { permission = "void", token = new string('A', 64) } } })).Is(428, "approval.needed");
        var (_, code, pin) = await shop.TillPerson("Supervisor", shop.Lahore);
        var token = (string)(await t.Http.Post("/till/approve", new { staffCode = code, pin, permission = "void" })).Ok()["token"]!;
        (await t.Http.Post(path, new { reason = "Mistake", approvals = new[] { new { permission = "void", token } } })).Ok();
        Assert.Equal(100_000, await shop.OnHand(v));
        Assert.Equal(1, await shop.Query<long>("SELECT count(*) FROM Sales WHERE Id = @i AND Voided = 1", ("@i", (Guid)s["id"]!))); // still on record
    }

    [Fact]
    public async Task Credit_comes_back_as_credit_never_cash()
    {
        var t = await shop.OpenTill(role: "Supervisor");
        var v = await shop.Product(price: 50000, stock: 50_000);
        var c = (Guid)(await (await shop.OwnerNow()).Post("/customers", new { name = "Credit customer", phone = "0300 " + Random.Shared.Next(1_000_000, 9_999_999), creditLimit = 60000, active = true })).Ok()["id"]!;
        var s = t.Sale([(v, 1000, 50000, 1800)], method: "account", customer: c);
        Assert.Equal("done", Status(await t.Sync("sale", s)));
        Assert.Equal("done  credit", Status(await t.Sync("sale", t.Sale([(v, 1000, 50000, 1800)], method: "account", customer: c)))); // over the limit
        var r = (await t.Http.Post("/till/returns", new { id = Guid.NewGuid(), shiftId = t.ShiftId, saleId = (Guid)s["id"]!, receiptNo = t.NextReceipt(), method = "cash", reason = "x", lines = new[] { new { lineId = (Guid)s["lines"]![0]!["id"]!, qty = 1000, restock = true } }, preview = false })).Ok();
        Assert.Equal(("account", -50000L), ((string)r["payments"][0]!["method"]!, (long)r["payments"][0]!["amount"]!));
        Assert.Equal(50000, await shop.Query<long>("SELECT Balance FROM Customers WHERE Id = @i", ("@i", c)));
        Assert.Equal(50000, await shop.Query<long>("SELECT sum(Amount) FROM CustomerEntries WHERE CustomerId = @i", ("@i", c)));
    }

    [Fact]
    public async Task The_cashier_counts_before_seeing_what_should_be_there()
    {
        var t = await shop.OpenTill();
        var v = await shop.Product(price: 11800);
        await t.Sync("sale", t.Sale([(v, 1000, 11800, 1800)]));
        Assert.Null((await t.Http.Get($"/till/shift/{t.ShiftId}")).Ok().Body!["expected"]);
        await t.Sync("shift.close", new { id = t.ShiftId, userId = t.Cashier, at = shop.Clock.Now, countedCash = 510000, note = "" });
        Assert.Equal(511800, (long)(await t.Http.Get($"/till/shift/{t.ShiftId}")).Ok()["expected"]!);
        Assert.Equal(1, await shop.Query<long>("SELECT count(*) FROM Audit WHERE Action = 'shift.difference' AND Detail LIKE '%-18.00%'"));
    }

    [Fact]
    public async Task A_till_is_told_nothing_it_does_not_need()
    {
        var t = await shop.OpenTill();
        await shop.Product(cost: 4321);
        var text = (await t.Http.Get("/till/data")).Ok().Body!.ToJsonString().ToLowerInvariant();
        Assert.Contains("\"products\"", text);
        foreach (var secret in (string[])["\"cost", "4321,", "pinhash", "passwordhash", "tokenhash", "\"balance", "\"creditlimit"]) Assert.DoesNotContain(secret, text);
    }

    [Fact]
    public async Task Three_tills_selling_at_once_lose_nothing()
    {
        var v = await shop.Product(stock: 1_000_000);
        var tills = new[] { await shop.OpenTill(), await shop.OpenTill(), await shop.OpenTill() };
        await Task.WhenAll(tills.Select(async t => { for (var i = 0; i < 15; i++) Assert.Equal("done", Status(await t.Sync("sale", t.Sale([(v, 1000, 11800, 1800)])))); }));
        Assert.Equal(955_000, await shop.OnHand(v));
        Assert.Equal(955_000, await shop.Query<long>("SELECT sum(Qty) FROM StockMoves WHERE VariantId = @v", ("@v", v)));
        Assert.Null((await (await shop.OwnerNow()).Get("/admin/audit/verify")).Ok().Body!["brokenAt"]);
    }
}
