using System.Text.Json.Nodes;

namespace SmaRetail.Tests;

[Collection("shop")]
public class RfidTests(Shop shop)
{
    private async Task<(Guid V, string[] Tags)> Tagged(int n)
    {
        var v = await shop.Product(price: 145000, stock: n * 1000, rfid: true);
        var epcs = Enumerable.Range(0, n).Select(_ => Shop.Epc()).ToArray();
        var r = (await (await shop.OwnerNow()).Post("/rfid/link", new { variantId = v, storeId = shop.Lahore, epcs })).Ok();
        Assert.All(r.Body!.AsArray(), x => Assert.True((bool)x!["ok"]!));
        return (v, epcs);
    }
    private async Task<(Guid Id, string Key)> Reader(string purpose, Guid? till = null)
    {
        var r = (await (await shop.OwnerNow()).Post("/rfid/readers", new { name = "Reader " + Guid.NewGuid().ToString("N")[..5], storeId = shop.Lahore, purpose, tillId = till, active = true })).Ok();
        return ((Guid)r["id"]!, (string)r["key"]!);
    }
    private Task<Answer> Read(string key, params string[] epcs) =>
        shop.NewBrowser().Send(HttpMethod.Post, "/rfid/reads", new { reads = epcs.Select(epc => new { epc, rssi = -50 }) }, [("X-Reader-Key", key)], marked: false);
    private Task<string?> StatusOf(string epc) => shop.Query<string>("SELECT Status FROM RfidTags WHERE Epc = @e", ("@e", epc));
    private static async Task<JsonNode> Claim(TestTill t, params string[] epcs) => (await t.Http.Post("/till/claim", new { epcs })).Ok().Body![0]!;
    private static bool Got(JsonNode claim) => (bool)claim["ok"]!;

    [Fact]
    public async Task Two_tills_can_never_sell_the_same_item()
    {
        var (v, tags) = await Tagged(1);
        var a = await shop.OpenTill();
        var b = await shop.OpenTill();
        var both = await Task.WhenAll(Claim(a, tags), Claim(b, tags));
        Assert.Equal(1, both.Count(Got));
        var (winner, loser) = Got(both[0]) ? (a, b) : (b, a);
        Assert.Equal("done", (string?)(await winner.Sync("sale", winner.Sale([(v, 1000, 145000, 1800)], epcs: tags)))["status"]);
        Assert.Equal("sold", await StatusOf(tags[0]));
        Assert.Contains("already been sold", (string)(await Claim(loser, tags))["reason"]!);
        // Two offline tills could still both sell it. The second sale is kept, and shouts.
        var second = await loser.Sync("sale", loser.Sale([(v, 1000, 145000, 1800)], epcs: tags, offline: true));
        Assert.Equal("done", (string?)second["status"]);
        Assert.Contains("rfid", (string)second["flags"]!);
    }

    [Fact]
    public async Task A_reserved_item_is_freed_when_removed_or_forgotten()
    {
        var (_, tags) = await Tagged(1);
        var a = await shop.OpenTill();
        var b = await shop.OpenTill();
        Assert.True(Got(await Claim(a, tags)));
        Assert.False(Got(await Claim(b, tags)));
        (await b.Http.Post("/till/release", new { epcs = tags })).Ok(); // only the till that holds it can let it go
        Assert.False(Got(await Claim(b, tags)));
        (await a.Http.Post("/till/release", new { epcs = tags })).Ok();
        Assert.True(Got(await Claim(b, tags)));
        shop.Clock.Forward(TimeSpan.FromMinutes(11));
        Assert.True(Got(await Claim(a, tags)));
    }

    [Fact]
    public async Task A_reader_needs_its_own_key_and_can_do_nothing_else_with_it()
    {
        var (_, key) = await Reader("stock");
        (await Read(new string('0', 64), Shop.Epc())).Is(401, "reader.unknown");
        (await Read("", Shop.Epc())).Is(401, "reader.unknown");
        (await Read(key, Shop.Epc())).Ok();
        Assert.Equal(0, await shop.Query<long>("SELECT count(*) FROM RfidReaders WHERE KeyHash = @k", ("@k", key)));
        (await shop.NewBrowser().Send(HttpMethod.Get, "/rfid/tags", null, [("X-Reader-Key", key)])).Is(401, "auth.required");
    }

    [Fact]
    public async Task A_new_key_or_switching_off_stops_the_old_one()
    {
        var (id, key) = await Reader("stock");
        var owner = await shop.OwnerNow();
        var fresh = (string)(await owner.Post($"/rfid/readers/{id}/key")).Ok()["key"]!;
        (await Read(key, Shop.Epc())).Is(401, "reader.unknown");
        (await Read(fresh, Shop.Epc())).Ok();
        (await owner.Put($"/rfid/readers/{id}", new { name = "Off", storeId = shop.Lahore, purpose = "stock", active = false })).Ok();
        (await Read(fresh, Shop.Epc())).Is(401, "reader.unknown");
    }

    [Fact]
    public async Task The_door_warns_about_unsold_items_only()
    {
        var (v, tags) = await Tagged(2);
        var t = await shop.OpenTill();
        await t.Sync("sale", t.Sale([(v, 1000, 145000, 1800)], epcs: [tags[0]]));
        var (_, key) = await Reader("door");
        Assert.False((bool)(await Read(key, tags[0], Shop.Epc())).Ok()["alarm"]!);
        Assert.True((bool)(await Read(key, tags[1])).Ok()["alarm"]!);
        Assert.Equal(0, (int)(await Read(key, tags[1])).Ok()["accepted"]!); // still standing there: warned once, not every second
        Assert.Equal(1, await shop.Query<long>("SELECT count(*) FROM RfidAlerts WHERE Epc = @e", ("@e", tags[1])));
    }

    [Fact]
    public async Task Reads_at_a_till_reach_that_till_at_once()
    {
        var (_, tags) = await Tagged(1);
        var t = await shop.OpenTill();
        var (_, key) = await Reader("till", t.Id);
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        using var m = new HttpRequestMessage(HttpMethod.Get, "/api/till/reads");
        using var r = await t.Http.Http.SendAsync(m, HttpCompletionOption.ResponseHeadersRead, stop.Token);
        using var lines = new StreamReader(await r.Content.ReadAsStreamAsync(stop.Token));
        Assert.Equal("retry: 2000", await lines.ReadLineAsync(stop.Token));
        var waiting = Task.Run(async () =>
        {
            while (await lines.ReadLineAsync(stop.Token) is { } l) if (l.StartsWith("data: ")) return JsonNode.Parse(l[6..]);
            return null;
        });
        // The listener starts just after the first line, so keep reading until it hears one.
        while (!waiting.IsCompleted) { (await Read(key, tags[0])).Ok(); shop.Clock.Forward(TimeSpan.FromSeconds(4)); await Task.WhenAny(waiting, Task.Delay(100, stop.Token)); }
        Assert.Equal(tags[0], (string?)(await waiting)!["epc"]);
        stop.Cancel();
    }

    [Fact]
    public async Task Adding_stock_by_tag_counts_each_tag_once()
    {
        var owner = await shop.OwnerNow();
        var v = await shop.Product(stock: 0, rfid: true, cost: 70000);
        var tags = Enumerable.Range(0, 3).Select(_ => Shop.Epc()).ToArray();
        Task<long> Stock(Guid id) => shop.Query<long>("SELECT COALESCE(SUM(OnHand), 0) FROM StockLevels WHERE VariantId = @v", ("@v", id));
        Task<Answer> Add(Browser who, Guid id, string[] epcs, bool addStock = true) => who.Post("/rfid/link", new { variantId = id, storeId = shop.Lahore, epcs, addStock });

        (await Add(owner, v, tags[..2])).Ok();
        Assert.Equal(2000, await Stock(v));
        var again = (await Add(owner, v, tags)).Ok(); // two old tags and one new
        Assert.Equal(1, again.Body!.AsArray().Count(x => (bool)x!["ok"]!));
        Assert.Equal(3000, await Stock(v));
        Assert.Equal("in-stock", await StatusOf(tags[2]));
        Assert.Equal(70000, await shop.Query<long>("SELECT MIN(UnitCost) FROM StockMoves WHERE VariantId = @v", ("@v", v)));

        (await Add(owner, v, [Shop.Epc()], addStock: false)).Ok(); // linking alone leaves the figure as it is
        Assert.Equal(3000, await Stock(v));

        var other = await shop.Product(stock: 0, rfid: true);
        Assert.False((bool)(await Add(owner, other, tags[..1])).Ok().Body![0]!["ok"]!); // a tag belongs to one item
        Assert.Equal(0, await Stock(other));

        var milk = await shop.Product(stock: 0, rfid: true, expiry: true);
        (await Add(owner, milk, [Shop.Epc()])).Is(400, "rfid.expiry");
        Assert.Equal(0, await Stock(milk));
    }

    [Fact]
    public async Task Counting_by_tag_finds_what_is_missing_and_never_counts_twice()
    {
        var (v, tags) = await Tagged(5);
        var owner = await shop.OwnerNow();
        shop.Clock.Forward(TimeSpan.FromSeconds(1));
        var count = (Guid)(await owner.Post("/stock/counts", new { storeId = shop.Lahore, name = "Shelf count" })).Ok()["id"]!;
        var r = (await owner.Post($"/stock/counts/{count}/tags", new { epcs = tags[..3].Concat([tags[0], Shop.Epc()]) })).Ok();
        Assert.Equal((3, 1), ((int)r["added"]!, (int)r["unknown"]!));
        Assert.Equal(0, (int)(await owner.Post($"/stock/counts/{count}/tags", new { epcs = tags[..3] })).Ok()["added"]!);
        (await owner.Post($"/stock/counts/{count}/post")).Ok();
        Assert.Equal(3000, await shop.OnHand(v));
        Assert.Equal(("in-stock", "missing"), (await StatusOf(tags[0]), await StatusOf(tags[4])));
    }

    [Fact]
    public async Task Tags_travel_with_a_transfer()
    {
        var (v, tags) = await Tagged(3);
        var lahore = await shop.OpenTill();
        var islamabad = await shop.OpenTill(shop.Islamabad);
        var owner = await shop.OwnerNow();
        Task<Answer> Send(params string[] epcs) => owner.Post("/stock/transfers", new { fromStoreId = shop.Lahore, toStoreId = shop.Islamabad, lines = new[] { new { variantId = v, qty = 2000, epcs } } });
        (await Send(Shop.Epc())).Is(400, "transfer.tags");
        (await Send(tags)).Is(400, "transfer.tags"); // three tags, two items
        var id = (Guid)(await Send(tags[..2])).Ok()["id"]!;
        Assert.Contains("on its way", (string)(await Claim(lahore, tags[0]))["reason"]!);
        (await owner.Post($"/stock/transfers/{id}/receive")).Ok();
        Assert.True(Got(await Claim(islamabad, tags[0])));
        Assert.False(Got(await Claim(lahore, tags[1])));
        Assert.Contains("in the stock of Islamabad", (string)(await Claim(lahore, tags[1]))["reason"]!);
        Assert.True(Got(await Claim(lahore, tags[2])));
        Assert.Equal((1000, 2000), (await shop.OnHand(v), await shop.OnHand(v, shop.Islamabad)));
    }

    [Fact]
    public async Task A_returned_item_can_be_sold_again_and_a_sold_tag_cannot_be_revived_by_hand()
    {
        var (v, tags) = await Tagged(1);
        var t = await shop.OpenTill(role: "Supervisor");
        var s = t.Sale([(v, 1000, 145000, 1800)], method: "card", epcs: tags);
        await t.Sync("sale", s);
        (await (await shop.OwnerNow()).Post("/rfid/status", new { epcs = tags, status = "in-stock" })).Is(400, "rfid.sold");
        (await t.Http.Post("/till/returns", new
        {
            id = Guid.NewGuid(), shiftId = t.ShiftId, saleId = (Guid)s["id"]!, receiptNo = t.NextReceipt(), method = "card", reason = "x", lines = new[] { new { lineId = (Guid)s["lines"]![0]!["id"]!, qty = 1000, restock = true, epcs = tags } }, preview = false,
        })).Ok();
        Assert.Equal("in-stock", await StatusOf(tags[0]));
        Assert.True(Got(await Claim(t, tags)));
    }
}
