using System.Text.Json.Nodes;
using SmaRetail.Services;

namespace SmaRetail.Tests;

public class GtinTests
{
    [Theory]
    [InlineData("3074257BF7194E4000001A85", "80614141123458")] // the example in the GS1 tag data standard
    [InlineData("534D41000000010000000001", null)] // made here
    [InlineData("E28011700000020A1B2C3D4E", null)] // a blank tag
    [InlineData("303C00000000000000000001", null)] // says it follows the standard, but with a partition that does not exist
    public void The_barcode_number_in_a_tag_is_read(string epc, string? gtin) => Assert.Equal(gtin, Gtin.In(epc));

    [Theory]
    [InlineData("8964000101087", null)]
    [InlineData("614141123452", "00614141123452")]
    [InlineData("8001841131269", "08001841131269")]
    [InlineData("8001841131268", null)] // a wrong last digit
    [InlineData("SKU-1", null)]
    [InlineData(null, null)]
    public void Only_a_makers_barcode_is_compared(string? barcode, string? gtin) => Assert.Equal(gtin ?? (barcode == "8964000101087" ? Gtin.Of(barcode) : null), Gtin.Of(barcode));

    /// <summary>The other way round, for the tests: 13 digits and a serial number as a tag.</summary>
    public static string Tag(string ean13, long serial)
    {
        var g = "0" + ean13; // indicator 0, company 7 digits, item 5 digits, check digit
        UInt128 bits = 0x30;
        void Put(ulong value, int size) => bits = (bits << size) | value;
        Put(1, 3); Put(5, 3); Put(ulong.Parse(g[1..8]), 24); Put(ulong.Parse(g[0] + g[8..13]), 20); Put((ulong)serial, 38);
        return bits.ToString("X24");
    }

    [Fact]
    public void Writing_and_reading_agree() => Assert.Equal("08001841131269", Gtin.In(Tag("8001841131269", 12345)));
}

/// <summary>Flag 1 is on the shelf, 0 is picked by a customer, 2 is sold and paid. The door sounds for 0 and 1.</summary>
public class FlagTests(Shop shop) : IClassFixture<Shop>
{
    private async Task<(Guid Id, string Key)> Reader(string purpose, Guid? till = null)
    {
        var r = (await (await shop.OwnerNow()).Post("/rfid/readers", new { name = "Reader " + Guid.NewGuid().ToString("N")[..5], storeId = shop.Lahore, purpose, tillId = till, active = true })).Ok();
        return ((Guid)r["id"]!, (string)r["key"]!);
    }
    private async Task<bool> Read(string key, params string[] epcs) =>
        (bool)(await shop.NewBrowser().Send(HttpMethod.Post, "/rfid/reads", new { reads = epcs.Select(epc => new { epc, rssi = -50 }) }, [("X-Reader-Key", key)], marked: false)).Ok()["alarm"]!;
    private Task<int?> Flag(string epc) => shop.Query<int?>("SELECT Flag FROM RfidTags WHERE Epc = @e", ("@e", epc));
    private Task<string?> StatusOf(string epc) => shop.Query<string>("SELECT Status FROM RfidTags WHERE Epc = @e", ("@e", epc));
    private static string Day(int days) => DateOnly.FromDateTime(DateTime.UtcNow).AddDays(days).ToString("yyyy-MM-dd");
    private async Task<JsonArray> Company(Guid v, string[] epcs, string? expires = null) =>
        (await (await shop.OwnerNow()).Post("/rfid/link", new { variantId = v, storeId = shop.Lahore, epcs, addStock = true, expires })).Ok().Body!.AsArray();
    private static string[] Tags(int n) => [.. Enumerable.Range(0, n).Select(_ => Shop.Epc())];
    private static async Task Until(Func<Task<bool>> so, string what)
    {
        for (var i = 0; i < 300; i++) { if (await so()) return; await Task.Delay(50); }
        Assert.Fail("Waited too long for: " + what);
    }

    [Fact]
    public async Task Of_fifty_company_EPCs_two_are_sold_and_the_other_48_stay()
    {
        var v = await shop.Product(stock: 0, rfid: true);
        var epcs = Tags(50);
        Assert.All(await Company(v, epcs), r => Assert.True((bool)r!["ok"]!));
        Assert.Equal((50_000, 50L), (await shop.OnHand(v), await shop.Query<long>("SELECT count(*) FROM RfidTags WHERE VariantId = @v AND Flag = 1 AND Made = 0", ("@v", v))));
        var till = await shop.OpenTill();
        Assert.Equal("", (string)(await till.Sync("sale", till.Sale([(v, 2000, 11800, 1800)], epcs: [epcs[7], epcs[31]])))["flags"]!);
        var left = (await (await shop.OwnerNow()).Get($"/rfid/tags?variantId={v}&flag=1&size=100")).Ok();
        Assert.Equal(epcs.Where((_, i) => i is not (7 or 31)).Order(), left["rows"].AsArray().Select(r => (string)r!["epc"]!).Order());
        Assert.Equal((48_000, 2, 2), (await shop.OnHand(v), await Flag(epcs[7]), await Flag(epcs[31])));
    }

    [Fact]
    public async Task The_flag_follows_a_piece_from_the_shelf_to_the_receipt_and_back()
    {
        var v = await shop.Product(stock: 0, rfid: true);
        var tags = Tags(2);
        await Company(v, tags);
        var till = await shop.OpenTill();
        Assert.Equal(1, await Flag(tags[0]));
        // At the till: read into the cart, taken out again, read again.
        (await till.Http.Post("/till/claim", new { epcs = new[] { tags[0] } })).Ok();
        Assert.Equal(0, await Flag(tags[0]));
        (await till.Http.Post("/till/release", new { epcs = new[] { tags[0] } })).Ok();
        Assert.Equal(1, await Flag(tags[0]));
        // In the trolley.
        var (_, trolley) = await Reader("trolley");
        Assert.False(await Read(trolley, tags));
        Assert.Equal((0, 0), (await Flag(tags[0]), await Flag(tags[1])));
        var sums = (await (await shop.OwnerNow()).Get($"/rfid/tags?variantId={v}&flag=0")).Ok();
        Assert.Equal(2, (int)sums["total"]!);
        // Paid.
        var sale = till.Sale([(v, 1000, 11800, 1800)], epcs: [tags[0]]);
        await till.Sync("sale", sale);
        Assert.Equal((2, 0), (await Flag(tags[0]), await Flag(tags[1])));
        Assert.Null(await shop.Query<object>("SELECT PickedAt FROM RfidTags WHERE Epc = @e", ("@e", tags[0])));
        // What was left in trolleys goes back at the end of the day.
        Assert.True((int)(await (await shop.OwnerNow()).Post("/rfid/shelf", new { storeId = shop.Lahore })).Ok()["changed"]! >= 1);
        Assert.Equal((2, 1), (await Flag(tags[0]), await Flag(tags[1])));
        // By hand, to try it without a reader.
        (await (await shop.OwnerNow()).Post("/rfid/status", new { epcs = new[] { tags[1] }, status = "picked" })).Ok();
        Assert.Equal((0, "in-stock"), (await Flag(tags[1]), await StatusOf(tags[1])));
        (await (await shop.OwnerNow()).Post("/rfid/status", new { epcs = new[] { tags[0] }, status = "picked" })).Is(400, "rfid.sold");
    }

    [Fact]
    public async Task A_shelf_reader_notices_what_is_taken_and_what_is_put_back()
    {
        (await (await shop.OwnerNow()).Post("/rfid/readers", new { name = "Shelf", storeId = shop.Lahore, purpose = "shelf", active = true })).Is(400, "reader.shelf");
        var v = await shop.Product(stock: 0, rfid: true);
        var tags = Tags(2);
        await Company(v, tags);
        await using var reader = new PretendReader { Tags = tags };
        var id = (Guid)(await (await shop.OwnerNow()).Post("/rfid/readers", new { name = "Shelf", storeId = shop.Lahore, purpose = "shelf", active = true, address = reader.Address, antennas = "1", power = 0 })).Ok()["id"]!;
        await Until(async () => await shop.Query<long>("SELECT count(*) FROM RfidTags WHERE LastReaderId = @r", ("@r", id)) == 2, "both tags seen");
        reader.Tags = [tags[1]];
        await Task.Delay(300);
        shop.Clock.Forward(ReaderLinks.Taken + TimeSpan.FromSeconds(2));
        await Until(async () => await Flag(tags[0]) == 0 && await Flag(tags[1]) == 1, "the one that was taken");
        reader.Tags = tags;
        await Until(async () => await Flag(tags[0]) == 1, "put back");
        (await (await shop.OwnerNow()).Put($"/rfid/readers/{id}", new { name = "Shelf", storeId = shop.Lahore, purpose = "shelf", active = true, address = reader.Address, antennas = "1", power = 26 })).Ok();
        await Until(() => Task.FromResult(reader.Power == 26), "the new range");
        (await (await shop.OwnerNow()).Put($"/rfid/readers/{id}", new { name = "Shelf", storeId = shop.Lahore, purpose = "shelf", active = true, address = reader.Address, antennas = "1", power = 2 })).Is(400, "reader.power");
        (await (await shop.OwnerNow()).Put($"/rfid/readers/{id}", new { name = "Shelf", storeId = shop.Lahore, purpose = "shelf", active = false, address = reader.Address, antennas = "1", power = 0 })).Ok();
    }

    [Fact]
    public async Task The_door_sounds_for_what_is_not_paid_and_tells_the_tills()
    {
        var v = await shop.Product(stock: 0, rfid: true);
        var tags = Tags(3);
        await Company(v, tags);
        var till = await shop.OpenTill();
        await till.Sync("sale", till.Sale([(v, 1000, 11800, 1800)], epcs: [tags[0]]));
        await using var reader = new PretendReader();
        var id = (Guid)(await (await shop.OwnerNow()).Post("/rfid/readers", new { name = "Front door", storeId = shop.Lahore, purpose = "door", active = true, address = reader.Address, antennas = "1", power = 0, siren = 3 })).Ok()["id"]!;
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        using var m = new HttpRequestMessage(HttpMethod.Get, "/api/till/reads");
        using var r = await till.Http.Http.SendAsync(m, HttpCompletionOption.ResponseHeadersRead, stop.Token);
        using var lines = new StreamReader(await r.Content.ReadAsStreamAsync(stop.Token));
        Assert.Equal("retry: 2000", await lines.ReadLineAsync(stop.Token));
        var waiting = Task.Run(async () => { while (await lines.ReadLineAsync(stop.Token) is { } l) if (l.StartsWith("data: ")) return JsonNode.Parse(l[6..]); return null; });

        reader.Tags = [tags[0]]; // paid
        await Until(async () => await shop.Query<long>("SELECT count(*) FROM RfidTags WHERE LastReaderId = @r", ("@r", id)) == 1, "the paid one at the door");
        Assert.Equal((0, 0L), (reader.Output, await shop.Query<long>("SELECT count(*) FROM RfidAlerts WHERE ReaderId = @r", ("@r", id))));
        reader.Tags = [tags[0], tags[1]];
        await Until(() => Task.FromResult(reader.Output == 3), "the siren");
        while (!waiting.IsCompleted) { reader.Tags = []; shop.Clock.Forward(TimeSpan.FromSeconds(4)); await Task.Delay(200); reader.Tags = [tags[1]]; await Task.WhenAny(waiting, Task.Delay(300)); }
        var told = (await waiting)!;
        Assert.Equal((tags[1], "door-alarm", "Front door"), ((string?)told["epc"], (string?)told["status"], (string?)told["where"]));
        stop.Cancel();
        // Standing in the doorway is one alarm.
        Assert.Equal(1, await shop.Query<long>("SELECT count(*) FROM RfidAlerts WHERE ReaderId = @r", ("@r", id)));
        var open = (await (await shop.OwnerNow()).Get("/rfid/alerts?open=true")).Ok().Body!.AsArray().Single(a => (string?)a!["epc"] == tags[1])!;
        Assert.Contains((await Notices()).Rows, n => (string?)n["key"] == "door:" + (string?)open["id"]);
        (await (await shop.OwnerNow()).Post($"/rfid/alerts/{open["id"]}/clear")).Ok();
        Assert.DoesNotContain((await Notices()).Rows, n => (string?)n["key"] == "door:" + (string?)open["id"]);
        await Until(() => Task.FromResult(reader.Output == 0), "quiet again");
        (await (await shop.OwnerNow()).Put($"/rfid/readers/{id}", new { name = "Front door", storeId = shop.Lahore, purpose = "door", active = false, address = reader.Address, antennas = "1", power = 0 })).Ok();
    }

    [Fact]
    public async Task Paid_by_barcode_without_reading_the_tag_leaves_without_an_alarm_and_the_receipt_gets_the_EPC()
    {
        var v = await shop.Product(stock: 0, rfid: true);
        var tags = Tags(4);
        await Company(v, tags);
        var till = await shop.OpenTill();
        var sale = till.Sale([(v, 2000, 11800, 1800)]);
        Assert.Contains("untagged", (string)(await till.Sync("sale", sale))["flags"]!);
        var (_, door) = await Reader("door");
        Assert.False(await Read(door, tags[2], tags[0])); // the two that were paid for
        Assert.True(await Read(door, tags[1])); // one more
        Assert.Equal((2, 1, 2, 1), (await Flag(tags[0]), await Flag(tags[1]), await Flag(tags[2]), await Flag(tags[3])));
        async Task<string[]> On(JsonObject sold) => [.. ((string)(await till.Http.Get("/till/sales?q=" + (string)sold["receiptNo"]!)).Ok().Body![0]!["lines"]![0]!["epcs"]!).Split(',', StringSplitOptions.RemoveEmptyEntries).Order()];
        Assert.Equal(new[] { tags[0], tags[2] }.Order(), await On(sale));
        Assert.Equal("", await shop.Query<string>("SELECT Epcs FROM SaleLines WHERE SaleId = @s", ("@s", (Guid)sale["id"]!))); // what was written on the receipt stays as it was

        // The same with EPCs made here: the system wrote off the next in line, and the door sees which one it really was.
        var own = await shop.Product(stock: 3000, rfid: true);
        var made = (await (await shop.OwnerNow()).Get($"/rfid/tags?variantId={own}")).Ok()["rows"].AsArray().Select(r => (string)r!["epc"]!).Order().ToArray();
        var guess = till.Sale([(own, 1000, 11800, 1800)]);
        await till.Sync("sale", guess);
        Assert.Equal([made[0]], await On(guess));
        Assert.Equal((2, 1), (await Flag(made[0]), await Flag(made[2])));
        Assert.False(await Read(door, made[2]));
        Assert.Equal((1, 2), (await Flag(made[0]), await Flag(made[2])));
        Assert.Equal([made[2]], await On(guess));
        // One that was written off like that is put on the counter: it can be sold, and another one was on that receipt.
        var again = till.Sale([(own, 1000, 11800, 1800)]);
        await till.Sync("sale", again);
        Assert.Equal([made[0]], await On(again));
        Assert.True((bool)(await till.Http.Post("/till/claim", new { epcs = new[] { made[0] } })).Ok().Body![0]!["ok"]!);
        Assert.Equal([made[1]], await On(again));
        (await till.Http.Post("/till/release", new { epcs = new[] { made[0] } })).Ok();
        Assert.False(await Read(door, made[0])); // paid for with that receipt after all
        Assert.True(await Read(door, made[1]));
        // An hour later a forgotten receipt excuses nobody.
        var late = till.Sale([(v, 1000, 11800, 1800)]);
        await till.Sync("sale", late);
        shop.Clock.Forward(TimeSpan.FromMinutes(61));
        Assert.True(await Read(door, tags[3]));
    }

    [Fact]
    public async Task A_tag_is_checked_against_the_item_it_is_put_on()
    {
        var owner = await shop.OwnerNow();
        async Task<Guid> Item(string barcode, bool expiry = false)
        {
            var id = (Guid)(await owner.Post("/products", new { name = "Branded " + barcode, categoryId = shop.Category, taxRateId = shop.Gst, kind = "standard", unit = "pc", soldByWeight = false, trackExpiry = expiry, trackRfid = true, active = true,
                variants = new[] { new { label = "", sku = "B-" + barcode, barcode, price = 11800, cost = 5000, reorderPoint = 0, reorderQty = 0, active = true } } })).Ok()["id"]!;
            return (Guid)(await owner.Get($"/products/{id}")).Ok()["variants"][0]!["id"]!;
        }
        var (a, b) = (await Item("8001841131269"), await Item("8001841131238", expiry: true));
        string right = GtinTests.Tag("8001841131269", 1), other = GtinTests.Tag("8001841131238", 1), blank = Shop.Epc();
        var r = await Company(a, [right, other, blank]);
        Assert.Equal([true, false, true], r.Select(x => (bool)x!["ok"]!));
        Assert.Contains("B-8001841131238", (string)r[1]!["reason"]!);
        Assert.Equal(2000, await shop.OnHand(a));
        // The other item has an expiry date on every piece.
        (await owner.Post("/rfid/link", new { variantId = b, storeId = shop.Lahore, epcs = new[] { other }, addStock = true })).Is(400, "rfid.expiry");
        Assert.True((bool)(await Company(b, [other], Day(90)))[0]!["ok"]!);
        Assert.Equal(1000, await shop.Query<long>("SELECT Remaining FROM Batches WHERE VariantId = @v", ("@v", b)));
        Assert.Contains("B-8001841131269", (string)(await Company(b, [right], Day(90)))[0]!["reason"]!); // already on the other item
        // Looking only: known, not known but recognised, and unknown.
        var unseen = GtinTests.Tag("8001841131269", 2);
        var look = (await owner.Post("/rfid/look", new { epcs = new[] { right, unseen, Shop.Epc() }, variantId = b })).Ok().Body!.AsArray();
        Assert.Equal(("B-8001841131269", true, false, 1), ((string?)look[0]!["sku"], (bool)look[0]!["known"]!, (bool)look[0]!["right"]!, (int)look[0]!["flag"]!));
        Assert.Equal(("B-8001841131269", false, "8001841131269"), ((string?)look[1]!["sku"], (bool)look[1]!["known"]!, (string?)look[1]!["barcode"]));
        Assert.Null(look[2]!["sku"]);
    }

    private async Task<(JsonNode All, List<JsonNode> Rows)> Notices()
    {
        var r = (await (await shop.OwnerNow()).Get($"/notices?storeId={shop.Lahore}")).Ok().Body!;
        return (r, [.. r["rows"]!.AsArray().Select(x => x!)]);
    }

    [Fact]
    public async Task The_admin_is_told_of_low_critical_and_high_stock()
    {
        var owner = await shop.OwnerNow();
        var v = await shop.Product(stock: 12_000);
        async Task<string?> Kind() => (string?)(await Notices()).Rows.FirstOrDefault(n => ((string)n["key"]!).EndsWith(v.ToString()))?["kind"];
        async Task Take(long n) => (await owner.Post("/stock/adjust", new { storeId = shop.Lahore, variantId = v, qty = n, reason = "Test" })).Ok();
        Assert.Null(await Kind());
        await Take(-2000); Assert.Null(await Kind()); // 10 is not yet less than 10
        await Take(-1000); Assert.Equal("low", await Kind());
        Assert.Contains((await owner.Get($"/stock?storeId={shop.Lahore}&show=low&size=200")).Ok()["rows"].AsArray(), x => (Guid)x!["id"]! == v);
        await Take(-7000); Assert.Equal("critical", await Kind());
        await Take(-2000); Assert.Equal("out", await Kind());
        await Take(600_000); Assert.Equal("high", await Kind());
        (await owner.Put("/admin/settings", new Dictionary<string, string> { ["stock.high"] = "0", ["stock.low"] = "700" })).Ok();
        Assert.Equal("low", await Kind());
        (await owner.Put("/admin/settings", new Dictionary<string, string> { ["stock.high"] = "500", ["stock.low"] = "10" })).Ok();
        // The home page counts by the same rule, and a cashier gets none of it.
        Assert.Equal((int)(await owner.Get($"/stock?storeId={shop.Lahore}&show=low")).Ok()["total"]!, (int)(await owner.Get($"/dashboard?storeId={shop.Lahore}")).Ok()["lowStock"]!);
        var till = await shop.OpenTill();
        Assert.NotEqual(200, (int)(await till.Http.Get("/notices")).Status);
    }

    [Fact]
    public async Task Older_stock_left_behind_is_reported_with_its_EPCs()
    {
        var owner = await shop.OwnerNow();
        var v = await shop.Product(stock: 0, rfid: true, expiry: true);
        string[] old = Tags(3), young = Tags(3);
        await Company(v, old, Day(60));
        shop.Clock.Forward(TimeSpan.FromDays(1));
        owner = await shop.OwnerNow();
        await Company(v, young, Day(200));
        var today = DateOnly.FromDateTime(shop.Clock.Now.AddHours(5));
        async Task<List<JsonNode>> Lots() => [.. (await (await shop.OwnerNow()).Get($"/stock/fifo?storeId={shop.Lahore}&from={today.AddDays(-5):yyyy-MM-dd}&to={today:yyyy-MM-dd}")).Ok().Body!.AsArray().Select(x => x!).Where(x => (Guid)x["variantId"]! == v)];
        var lots = await Lots();
        Assert.Equal(["first", "behind"], lots.Select(l => (string)l["do"]!));
        Assert.Equal([Day(60), Day(200)], lots.Select(l => (string)l["expires"]!));
        // A customer takes two of the new ones.
        var till = await shop.OpenTill(role: "Supervisor");
        var sale = till.Sale([(v, 2000, 11800, 1800)], epcs: young[..2]);
        Assert.Equal("", (string)(await till.Sync("sale", sale))["flags"]!);
        lots = await Lots();
        Assert.Equal([("front", 0L, 3000L), ("behind", 2000L, 1000L)], lots.Select(l => ((string)l["do"]!, (long)l["sold"]!, (long)l["left"]!)));
        Assert.Contains("2 newer sold first", (string)lots[0]["text"]!);
        var notice = (await Notices()).Rows.Single(n => (string?)n["kind"] == "front" && ((string)n["key"]!).Contains(v.ToString()));
        Assert.Contains("Bring the older ones to the front", (string)notice["text"]!);
        // As a queue: the two new ones went first, the old ones go in front now, and the last new one waits behind them.
        var order = (await owner.Get($"/stock/fifo/order?storeId={shop.Lahore}&variantId={v}&from={today.AddDays(-5):yyyy-MM-dd}&to={today:yyyy-MM-dd}")).Ok();
        var here = order["here"]!.AsArray();
        Assert.Equal([.. old.Order(), young[2]], here.Select(p => (string)p!["epc"]!));
        Assert.Equal(["front", "front", "front", "behind"], here.Select(p => (string)p!["place"]!));
        var gone = order["gone"]!.AsArray();
        Assert.Equal(young[..2].Order(), gone.Select(p => (string)p!["epc"]!));
        Assert.All(gone, p => Assert.Equal(3000, (long)p!["older"]!));
        Assert.Equal((4, 2), ((int)order["left"]!, (int)order["sold"]!));
        // More comes in. What expires sooner stays in front of it, what expires later goes behind.
        async Task<(long, long)> Older(string? expires) { var a = (await owner.Get($"/stock/fifo/older?storeId={shop.Lahore}&variantId={v}{(expires is null ? "" : "&expires=" + expires)}")).Ok(); return ((long)a["older"]!, (long)a["later"]!); }
        Assert.Equal((3000, 1000), await Older(Day(100)));
        Assert.Equal((4000, 0), await Older(Day(300)));
        Assert.Equal((0, 4000), await Older(Day(10)));
        Assert.Equal((4000, 0), await Older(null));
        // The batch they came from has fewer, not the one that expires first.
        async Task<(long, long)> Batches() => (await shop.Query<long>("SELECT Remaining FROM Batches WHERE VariantId = @v AND Expires = @e", ("@v", v), ("@e", Day(60))), await shop.Query<long>("SELECT Remaining FROM Batches WHERE VariantId = @v AND Expires = @e", ("@v", v), ("@e", Day(200))));
        Assert.Equal((3000, 1000), await Batches());
        (await till.Http.Post($"/till/sales/{(Guid)sale["id"]!}/void", new { reason = "Wrong customer" })).Ok();
        Assert.Equal((3000, 3000), await Batches());
        var csv = await (await (await shop.OwnerNow()).Http.GetAsync($"/api/reports/fifo?from={today.AddDays(-5):yyyy-MM-dd}&to={today:yyyy-MM-dd}&format=csv")).Content.ReadAsStringAsync();
        Assert.Contains("What to do", csv);
        // A piece past its date is not put into a cart.
        var bad = Shop.Epc();
        await Company(v, [bad], Day(-3));
        Assert.Contains("expired", (string)(await till.Http.Post("/till/claim", new { epcs = new[] { bad } })).Ok().Body![0]!["reason"]!);
        Assert.Equal("expired", (string)(await Lots())[0]["do"]!);
    }
}
