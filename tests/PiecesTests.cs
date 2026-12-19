using System.Text.Json.Nodes;
using SmaRetail.Domain;
using SmaRetail.Services;

namespace SmaRetail.Tests;

/// <summary>Every piece has its own EPC, and every way Retail Plus could find an item still finds it.</summary>
public class PiecesTests(Shop shop) : IClassFixture<Shop>
{
    private async Task<JsonNode> Add(Guid v, long pieces, object? extra = null, int make = 0) =>
        (await (await shop.OwnerNow()).Post("/stock/add", new { storeId = shop.Lahore, variantId = v, qty = pieces * 1000, reason = "Delivery", pieces = extra, make })).Ok().Body!;
    private async Task<long> Tags(Guid v) => await shop.Query<long>("SELECT count(*) FROM RfidTags WHERE VariantId = @v", ("@v", v));
    private async Task<Guid> Item(string kind = "standard", bool serialized = false, bool weight = false, string? sku = null, long price = 11800, string? notes = null)
    {
        var owner = await shop.OwnerNow();
        var id = (Guid)(await owner.Post("/products", new
        {
            name = "Piece " + Guid.NewGuid().ToString("N")[..8], categoryId = shop.Category, taxRateId = shop.Gst, kind, unit = weight ? "kg" : "pc", soldByWeight = weight, trackExpiry = false, trackRfid = false, serialized, notes, active = true,
            variants = new[] { new { label = "", sku = sku ?? "", price, cost = 5000, reorderPoint = 0, reorderQty = 0, active = true, bin = "Shelf 4" } },
        })).Ok()["id"]!;
        return (Guid)(await owner.Get($"/products/{id}")).Ok()["variants"][0]!["id"]!;
    }

    [Fact]
    public async Task Fifty_pieces_get_fifty_different_EPCs()
    {
        var v = await shop.Product(stock: 0);
        var r = await Add(v, 50, make: 50);
        var epcs = r["epcs"]!.AsArray().Select(e => (string)e!).ToList();
        Assert.Equal(50, epcs.Distinct().Count());
        Assert.All(epcs, e => Assert.Equal(e, Epc.Clean(e)));
        Assert.Equal((50_000, 50), (await shop.OnHand(v), await Tags(v)));
        // The next entry goes on from there and repeats nothing.
        var more = (await Add(v, 3, make: 3))["epcs"]!.AsArray().Select(e => (string)e!);
        Assert.Empty(more.Intersect(epcs));
        // One entry can be listed again on its own, to print or to write the tags.
        var list = (await (await shop.OwnerNow()).Get($"/rfid/tags?entryId={r["entryId"]}")).Ok();
        Assert.Equal(50, (int)list["total"]!);
    }

    [Fact]
    public async Task Selling_without_an_EPC_is_marked_only_when_a_real_tag_could_have_been_read()
    {
        var till = await shop.OpenTill();
        var v = await shop.Product(stock: 0);
        await Add(v, 5, make: 5);
        Assert.DoesNotContain("untagged", (string)(await till.Sync("sale", till.Sale([(v, 1000, 11800, 1800)])))["flags"]!);
        await Add(v, 1, new[] { new { epc = Shop.Epc() } });
        // Four pieces with an EPC that was only made, and one with a real tag. Without a reading it must have been one of the four.
        Assert.DoesNotContain("untagged", (string)(await till.Sync("sale", till.Sale([(v, 4000, 11800, 1800)])))["flags"]!);
        Assert.Contains("untagged", (string)(await till.Sync("sale", till.Sale([(v, 1000, 11800, 1800)])))["flags"]!);
    }

    [Fact]
    public async Task Tags_that_were_read_are_kept_and_the_rest_are_made()
    {
        var v = await shop.Product(stock: 0);
        var read = new[] { Shop.Epc(), Shop.Epc() };
        await Add(v, 5, read.Select(epc => new { epc }), make: 3);
        Assert.Equal((5000, 5), (await shop.OnHand(v), await Tags(v)));
        Assert.Equal(3, await shop.Query<long>("SELECT count(*) FROM RfidTags WHERE VariantId = @v AND Made = 1", ("@v", v)));
    }

    [Fact]
    public async Task One_bad_EPC_refuses_the_whole_entry()
    {
        var owner = await shop.OwnerNow();
        var (v, other) = (await shop.Product(stock: 0), await shop.Product(stock: 0));
        var taken = Shop.Epc();
        await Add(other, 1, new[] { new { epc = taken } });
        var good = Shop.Epc();
        async Task Refused(string code, long pieces, int make, params string[] epcs) =>
            (await owner.Post("/stock/add", new { storeId = shop.Lahore, variantId = v, qty = pieces * 1000, reason = "Delivery", pieces = epcs.Select(epc => new { epc }), make })).Is(400, code);
        await Refused("receive.tag", 2, 0, good, taken);
        await Refused("epc.twice", 2, 0, good, good);
        await Refused("epc.format", 2, 0, good, "not a tag");
        await Refused("receive.tags", 2, 1, good, Shop.Epc());
        Assert.Equal((0, 0), (await shop.OnHand(v), await Tags(v)));
    }

    [Fact]
    public async Task Stock_from_before_can_be_given_EPCs_without_changing_the_figure()
    {
        var owner = await shop.OwnerNow();
        var v = await shop.Product(stock: 7000);
        Assert.Equal(7, (await owner.Post("/rfid/give", new { variantId = v, storeId = shop.Lahore })).Ok()["epcs"]!.AsArray().Count);
        Assert.Equal((7000, 7), (await shop.OnHand(v), await Tags(v)));
        (await owner.Post("/rfid/give", new { variantId = v, storeId = shop.Lahore })).Is(400, "epc.none");
    }

    [Fact]
    public async Task A_made_EPC_can_be_replaced_by_the_one_on_the_real_tag()
    {
        var owner = await shop.OwnerNow();
        var v = await shop.Product(stock: 0);
        var made = (string)(await Add(v, 1, make: 1))["epcs"]![0]!;
        var real = Shop.Epc();
        (await owner.Post("/rfid/retag", new { epc = made, to = real })).Ok();
        Assert.Equal((1000, 1), (await shop.OnHand(v), await Tags(v)));
        Assert.Equal(real, await shop.Query<string>("SELECT Epc FROM RfidTags WHERE VariantId = @v", ("@v", v)));
        (await owner.Post("/rfid/retag", new { epc = real, to = real })).Is(400, "epc.taken");
    }

    [Fact]
    public async Task A_serialized_item_needs_a_serial_number_for_each_piece()
    {
        var owner = await shop.OwnerNow();
        var v = await Item(serialized: true);
        Task<Answer> Try(long pieces, params string[] serials) => owner.Post("/stock/add", new { storeId = shop.Lahore, variantId = v, qty = pieces * 1000, reason = "Delivery", pieces = serials.Select(serial => new { serial }), make = 0 });
        (await Try(2, "330-8V5-7G0")).Is(400, "serial.needed");
        (await Try(2, "330-8V5-7G0", "330-8v5-7g0")).Is(400, "serial.twice");
        Assert.Equal(2, (await Try(2, "330-8V5-7G0", "338-8V5-8G1")).Ok()["epcs"]!.AsArray().Count);
        (await Try(1, "330-8V5-7G0")).Is(400, "serial.known");
        Assert.Equal((2000, 2), (await shop.OnHand(v), await Tags(v)));

        // The receipt says which one was sold, and that one is gone from the list.
        var epc = (await shop.Query<string>("SELECT Epc FROM RfidTags WHERE VariantId = @v AND Serial = '338-8V5-8G1'", ("@v", v)))!;
        var till = await shop.OpenTill();
        var sold = await till.Sync("sale", till.Sale([(v, 1000, 11800, 1800)], epcs: [epc]));
        Assert.Equal("done", (string?)sold["status"]);
        Assert.Equal("338-8V5-8G1", await shop.Query<string>("SELECT Serials FROM SaleLines WHERE VariantId = @v", ("@v", v)));
        Assert.Equal("sold", await shop.Query<string>("SELECT Status FROM RfidTags WHERE Epc = @e", ("@e", epc)));
        // Sold without saying which one: kept, and marked for someone to look at.
        Assert.Contains("serial", (string)(await till.Sync("sale", till.Sale([(v, 1000, 11800, 1800)])))["flags"]!);
    }

    [Theory]
    [InlineData("code"), InlineData("dept"), InlineData("name"), InlineData("epc"), InlineData("serial"), InlineData("")]
    public async Task Items_are_found_by_stock_code_department_description_EPC_or_serial(string by)
    {
        var owner = await shop.OwnerNow();
        var v = await Item(serialized: true, sku: "RP-" + Guid.NewGuid().ToString("N")[..6].ToUpperInvariant());
        var serial = "SN-" + Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var epc = (string)(await Add(v, 1, new[] { new { serial } }))["epcs"]![0]!;
        var sku = (await shop.Query<string>("SELECT Sku FROM Variants WHERE Id = @v", ("@v", v)))!;
        var name = (await shop.Query<string>("SELECT Name FROM Products WHERE Id = (SELECT ProductId FROM Variants WHERE Id = @v)", ("@v", v)))!;
        var dept = (await shop.Query<string>("SELECT Name FROM Categories WHERE Id = @c", ("@c", shop.Category)))!;
        var (q, way) = by switch { "code" => (sku, by), "dept" => (dept, by), "name" => (name, by), "epc" => (epc, by), "serial" => (serial, "epc"), _ => (serial, "") };

        foreach (var path in new[] { "/stock", "/products", "/variants", "/rfid/tags" })
        {
            var r = (await owner.Get($"{path}?q={Uri.EscapeDataString(q)}&by={way}&storeId={shop.Lahore}")).Ok().Body!.ToJsonString();
            Assert.Contains(sku, r);
        }
        // A stock code is not found by looking among the descriptions, and the other way round.
        if (by == "code") Assert.DoesNotContain(sku, (await owner.Get($"/stock?q={sku}&by=name")).Ok().Body!.ToJsonString());
        if (by == "name") Assert.DoesNotContain(sku, (await owner.Get($"/stock?q={Uri.EscapeDataString(name)}&by=code")).Ok().Body!.ToJsonString());
    }

    [Fact]
    public async Task A_scale_label_sells_at_exactly_the_printed_price()
    {
        var v = await Item(weight: true, price: 43_210);
        await (await shop.OwnerNow()).Post("/stock/adjust", new { storeId = shop.Lahore, variantId = v, qty = 50_000, reason = "Opening" });
        var till = await shop.OpenTill();
        // Rs 87.65 on the label at Rs 432.10 a kilo is 0.203 kg. Worked back, that would be Rs 87.72.
        JsonObject Labelled(long label)
        {
            var sale = till.Sale([(v, 203, 43_210, 1800)]);
            var p = Pricing.Price(new([new PriceLine(v, Guid.Empty, 203, 43_210, 1800, LabelTotal: label)], [], shop.Lahore, DateOnly.FromDateTime(shop.Clock.Now), true));
            var line = sale["lines"]![0]!;
            line["labelTotal"] = label; line["total"] = p.Total; line["tax"] = p.Tax;
            (sale["gross"], sale["tax"], sale["total"], sale["rounding"]) = (p.Gross, p.Tax, p.Total, Pricing.CashRounding(p.Total, 100));
            sale["payments"]![0]!["amount"] = p.Total + Pricing.CashRounding(p.Total, 100);
            return sale;
        }
        var r = await till.Sync("sale", Labelled(8765));
        Assert.Equal(("done", ""), ((string?)r["status"], (string?)r["flags"]));
        Assert.Equal(8765, await shop.Query<long>("SELECT LabelTotal FROM SaleLines WHERE VariantId = @v", ("@v", v)));
        // A "label" that does not fit the weight is somebody's own price.
        Assert.Contains("price", (string)(await till.Sync("sale", Labelled(4000)))["flags"]!);
    }

    [Fact]
    public async Task A_service_is_sold_without_touching_stock()
    {
        var owner = await shop.OwnerNow();
        var v = await Item("service");
        (await owner.Post("/stock/adjust", new { storeId = shop.Lahore, variantId = v, qty = 1000, reason = "Opening" })).Is(400, "stock.service");
        var till = await shop.OpenTill();
        var r = await till.Sync("sale", till.Sale([(v, 1000, 11800, 1800)]));
        Assert.Equal(("done", ""), ((string?)r["status"], (string?)r["flags"]));
        Assert.Equal(0, await shop.Query<long>("SELECT count(*) FROM StockMoves WHERE VariantId = @v", ("@v", v)));
    }

    [Fact]
    public async Task The_till_is_sent_serial_numbers_notes_and_places()
    {
        var v = await Item(serialized: true, notes: "Two years' warranty.");
        await Add(v, 1, new[] { new { serial = "TILL-1" } });
        var till = await shop.OpenTill();
        var data = (await till.Http.Get("/till/data")).Ok().Body!.ToJsonString();
        Assert.Contains("TILL-1", data);
        Assert.Contains("warranty", data);
        Assert.Contains("Shelf 4", data);
    }
}
