using System.Text.Json.Nodes;
using SmaRetail.Domain;

namespace SmaRetail.Tests;

/// <summary>Stock that leaves without a sale takes its tags off, so the same tags can go on other pieces.</summary>
public class LeavingTests(Shop shop) : IClassFixture<Shop>
{
    private static string[] Some(int n) => [.. Enumerable.Range(0, n).Select(_ => Shop.Epc())];

    private async Task<Answer> Add(Guid v, string[] epcs, Guid? store = null, string? expires = null) =>
        await (await shop.OwnerNow()).Post("/stock/add", new { storeId = store ?? shop.Lahore, variantId = v, qty = epcs.Length * 1000, reason = "Delivery", pieces = epcs.Select(epc => new { epc }), expires });
    private async Task<Answer> Take(Guid v, int pieces, string[]? epcs = null) =>
        await (await shop.OwnerNow()).Post("/stock/adjust", new { storeId = shop.Lahore, variantId = v, qty = -pieces * 1000, reason = "Damaged", epcs });
    private Task<string?> Status(string epc) => shop.Query<string>("SELECT Status FROM RfidTags WHERE Epc = @e", ("@e", epc));
    private Task<long> Count(Guid v, string status) => shop.Query<long>("SELECT count(*) FROM RfidTags WHERE VariantId = @v AND Status = @s", ("@v", v), ("@s", status));

    [Fact]
    public async Task Deleting_an_item_takes_its_stock_out_and_frees_its_tags()
    {
        var owner = await shop.OwnerNow();
        var (v, other) = (await shop.Product(stock: 0), await shop.Product(stock: 0));
        var (here, there) = (Some(5), Some(2));
        (await Add(v, here)).Ok(); (await Add(v, there, shop.Islamabad)).Ok();
        (await owner.Post("/rfid/status", new { epcs = new[] { here[4] }, status = "missing" })).Ok();
        var till = await shop.OpenTill();
        await till.Sync("sale", till.Sale([(v, 1000, 11800, 1800)], epcs: [here[0]]));
        Assert.Equal("sold", await Status(here[0]));

        // On another item they are duplicates, as long as the first one is there.
        Assert.NotEqual(200, (int)(await Add(other, here[1..3])).Status);
        (await owner.Post($"/inventory/{v}/active", new { active = false })).Ok();
        Assert.Equal((0, 0), (await shop.OnHand(v), await shop.OnHand(v, shop.Islamabad)));
        Assert.Equal((6, 1, 0), (await Count(v, "retired"), await Count(v, "sold"), await Count(v, "in-stock")));
        // It is on record why the stock went, and the sale is as it was.
        var moves = (await owner.Get($"/stock/moves?variantId={v}")).Ok().Body!.AsArray();
        Assert.Equal(2, moves.Count(m => (string?)m!["note"] == "The item was deleted"));
        Assert.True((await owner.Post("/rfid/look", new { epcs = here[1..2] })).Ok().Body!.AsArray().All(t => (bool)t!["free"]!));

        // The same tags now go on another item. The sold one does not.
        (await Add(other, [.. here[1..], .. there])).Ok();
        Assert.Equal((6_000, 6), (await shop.OnHand(other), await Count(other, "in-stock")));
        Assert.NotEqual(200, (int)(await Add(other, here[..1])).Status);

        // Put back, it starts with nothing and takes nothing from the other.
        (await owner.Post("/inventory/active", new { active = true, ids = new[] { v } })).Ok();
        Assert.Equal((0, 0, 6), (await shop.OnHand(v), await Count(v, "in-stock"), await Count(other, "in-stock")));
    }

    [Fact]
    public async Task Taking_some_out_frees_the_tags_of_those_pieces_and_the_last_ones_free_all()
    {
        var (v, other) = (await shop.Product(stock: 0), await shop.Product(stock: 0));
        var (epcs, foreign) = (Some(6), Some(1));
        (await Add(v, epcs)).Ok(); (await Add(other, foreign)).Ok();

        // Only pieces of this item, and no more than leave. A refused change changes nothing.
        (await Take(v, 2, [epcs[0], foreign[0]])).Is(400, "epc.other");
        (await Take(v, 1, epcs[..2])).Is(400, "epc.many");
        (await (await shop.OwnerNow()).Post("/stock/adjust", new { storeId = shop.Lahore, variantId = v, qty = 1000, reason = "Found", epcs = epcs[..1] })).Is(400, "epc.many");
        Assert.Equal((6_000, 6), (await shop.OnHand(v), await Count(v, "in-stock")));

        var done = (await Take(v, 2, epcs[..2])).Ok();
        Assert.Equal((4_000, 2), ((long)done["onHand"]!, (int)done["free"]!));
        Assert.Equal(("retired", "retired", "in-stock"), (await Status(epcs[0]), await Status(epcs[1]), await Status(epcs[2])));

        // Nobody knows which one was lost: the figure goes down, and no tag is guessed.
        Assert.Equal(0, (int)(await Take(v, 1)).Ok()["free"]!);
        Assert.Equal((3_000, 4), (await shop.OnHand(v), await Count(v, "in-stock")));

        // Nothing left, so no tag can be on a piece any more.
        Assert.Equal(4, (int)(await Take(v, 3)).Ok()["free"]!);
        Assert.Equal((0, 0), (await shop.OnHand(v), await Count(v, "in-stock")));
        (await Add(other, epcs)).Ok();
    }

    [Fact]
    public async Task A_piece_that_leaves_comes_out_of_its_own_batch()
    {
        var v = await shop.Product(stock: 0, expiry: true);
        var (soon, late) = (Some(2), Some(2));
        var (first, second) = (DateTime.UtcNow.AddDays(30).ToString("yyyy-MM-dd"), DateTime.UtcNow.AddDays(300).ToString("yyyy-MM-dd"));
        (await Add(v, soon, expires: first)).Ok(); (await Add(v, late, expires: second)).Ok();
        (await Take(v, 1, late[..1])).Ok();
        Task<long> Left(string date) => shop.Query<long>("SELECT SUM(Remaining) FROM Batches WHERE VariantId = @v AND Expires = @d", ("@v", v), ("@d", date));
        Assert.Equal((2_000, 1_000), (await Left(first), await Left(second)));
    }

    [Fact]
    public async Task What_is_on_its_way_is_received_before_the_item_can_be_deleted()
    {
        var owner = await shop.OwnerNow();
        var v = await shop.Product(stock: 0);
        var epcs = Some(3);
        (await Add(v, epcs)).Ok();
        var sent = (Guid)(await owner.Post("/stock/transfers", new { fromStoreId = shop.Lahore, toStoreId = shop.Islamabad, lines = new[] { new { variantId = v, qty = 2000, epcs = epcs[..2] } } })).Ok()["id"]!;
        (await owner.Post($"/inventory/{v}/active", new { active = false })).Is(400, "item.transit");
        Assert.Equal((1_000, 2), (await shop.OnHand(v), await Count(v, "in-transit")));
        (await owner.Post($"/stock/transfers/{sent}/receive")).Ok();
        (await owner.Post($"/inventory/{v}/active", new { active = false })).Ok();
        Assert.Equal((0, 0, 3), (await shop.OnHand(v), await shop.OnHand(v, shop.Islamabad), await Count(v, "retired")));
    }

    [Fact]
    public async Task A_count_that_was_going_on_does_not_bring_a_deleted_item_back()
    {
        var owner = await shop.OwnerNow();
        var v = await shop.Product(stock: 0);
        var epcs = Some(3);
        (await Add(v, epcs)).Ok();
        var count = (Guid)(await owner.Post("/stock/counts", new { storeId = shop.Lahore, name = "Shelf count" })).Ok()["id"]!;
        (await owner.Post($"/stock/counts/{count}/tags", new { epcs = epcs[..2] })).Ok();
        (await owner.Post($"/inventory/{v}/active", new { active = false })).Ok();
        (await owner.Post($"/stock/counts/{count}/post")).Ok();
        Assert.Equal((0, 3), (await shop.OnHand(v), await Count(v, "retired")));
    }
}
