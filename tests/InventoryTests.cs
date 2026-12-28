using System.Net;

namespace SmaRetail.Tests;

/// <summary>"Check stock": any of an item's three codes tells how many came in, how many were sold and how many are left.</summary>
[Collection("shop")]
public class InventoryTests(Shop shop)
{
    private const string Pixel = "/9j/4AAQSkZJRgABAQ=="; // enough to look like a JPG

    private async Task<(Guid Product, Guid Variant, string Sku, string Barcode, string Name)> Item(int stock, string? picture = null)
    {
        var mark = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var (name, sku, barcode) = ("Green tea " + mark, "TEA-" + mark, "B" + mark);
        var id = (Guid)(await (await shop.OwnerNow()).Post("/products", new
        {
            name, categoryId = shop.Category, taxRateId = shop.Gst, kind = "standard", unit = "pc", soldByWeight = false, trackExpiry = false, trackRfid = true, active = true, picture, giveEpcs = true, stockStoreId = shop.Lahore,
            variants = new[] { new { label = "", sku, barcode, price = 11800, cost = 5000, reorderPoint = 5000, reorderQty = 0, inStock = stock * 1000, active = true } },
        })).Ok()["id"]!;
        return (id, await shop.Query<string>("SELECT Id FROM Variants WHERE Sku = @s", ("@s", sku)) is { } v ? Guid.Parse(v) : default, sku, barcode, name);
    }
    private async Task<Answer> Check(string code, string more = "") => (await (await shop.OwnerNow()).Get($"/inventory/check?code={Uri.EscapeDataString(code)}{more}")).Ok();

    [Fact]
    public async Task What_is_searched_in_puts_every_list_in_order_with_the_blanks_last()
    {
        var owner = await shop.OwnerNow();
        var made = new[] { await Item(3), await Item(2), await Item(4) };
        await shop.Query<int?>("UPDATE Variants SET Barcode = NULL WHERE Id = @v", ("@v", made[1].Variant));
        async Task<List<string>> Column(string path, string by, string field)
        {
            var all = new List<string>();
            for (var page = 0; ; page++)
            {
                var a = (await owner.Get($"{path}{(path.Contains('?') ? '&' : '?')}{(path.StartsWith("/inventory") ? $"by={by}&sort={(by == "sku" ? "code" : by)}&skip={page * 100}&take=100" : $"by={by}&page={page}&size=100")}")).Ok();
                all.AddRange(a["rows"].AsArray().Select(r => (string?)r![field] ?? ""));
                if (all.Count >= (int)a["total"]!) return all;
            }
        }
        foreach (var (path, dept) in new[] { ("/stock", "category"), ("/rfid/tags", "dept"), ("/inventory", "dept") })
            foreach (var (by, field) in new[] { ("sku", "sku"), ("barcode", "barcode"), ("name", "name"), ("dept", dept), ("supplier", "supplier"), ("epc", "epc") })
            {
                var seen = await Column(path, by, field);
                Assert.True(seen.Count >= 3, $"{path} by {by}");
                var filled = seen.TakeWhile(x => x != "").ToList();
                Assert.All(seen.Skip(filled.Count), x => Assert.Equal("", x)); // blanks last
                Assert.Equal(filled.Order(StringComparer.InvariantCultureIgnoreCase), filled, StringComparer.InvariantCultureIgnoreCase);
            }
        Assert.Contains("", await Column("/inventory", "barcode", "barcode"));
    }

    [Fact]
    public async Task Any_of_the_three_codes_tells_what_was_sold_and_what_is_left()
    {
        var x = await Item(20);
        var t = await shop.OpenTill(role: "Supervisor");
        var sale = t.Sale([(x.Variant, 3000, 11800, 1800)]);
        Assert.Equal("done", (string?)(await t.Sync("sale", sale))["status"]);
        var wrong = t.Sale([(x.Variant, 2000, 11800, 1800)]);
        Assert.Equal("done", (string?)(await t.Sync("sale", wrong))["status"]);
        (await t.Http.Post($"/till/sales/{(Guid)wrong["id"]!}/void", new { reason = "Mistake" })).Ok(); // a voided sale sold nothing
        (await (await shop.OwnerNow()).Post("/stock/adjust", new { storeId = shop.Lahore, variantId = x.Variant, qty = -1000, reason = "Damaged" })).Ok();

        var epc = (await shop.Query<string>("SELECT TOP 1 Epc FROM RfidTags WHERE VariantId = @v AND Status = 'in-stock' ORDER BY Epc DESC", ("@v", x.Variant)))!;
        foreach (var (code, by) in new[] { (x.Sku, "SKU"), (x.Sku.ToLowerInvariant(), "SKU"), (x.Barcode, "barcode"), (epc, "EPC") })
        {
            var a = await Check(code);
            Assert.Equal((by, x.Sku, x.Barcode, 16), ((string)a["by"]!, (string)a["item"]["sku"]!, (string)a["item"]["barcode"]!, (int)a["item"]["epcs"]!));
            var lahore = a["stores"].AsArray().Single(s => (Guid)s!["id"]! == shop.Lahore)!;
            Assert.Equal((20_000, 3_000, 1_000, 16_000), ((long)lahore["added"]!, (long)lahore["sold"]!, (long)lahore["takenOut"]!, (long)lahore["left"]!));
            var other = a["stores"].AsArray().Single(s => (Guid)s!["id"]! == shop.Islamabad)!;
            Assert.Equal((0, 0), ((long)other["added"]!, (long)other["left"]!));
        }
        var piece = (await Check(epc))["piece"];
        Assert.Equal((epc, "in-stock", "Lahore"), ((string)piece["epc"]!, (string)piece["status"]!, (string)piece["store"]!));

        var gone = (await shop.Query<string>("SELECT TOP 1 Epc FROM RfidTags WHERE VariantId = @v AND Status = 'sold'", ("@v", x.Variant)))!;
        Assert.Equal("sold", (string)(await Check(gone))["piece"]["status"]!);

        // The list says the same, and can be searched by either code alone.
        foreach (var (by, code) in new[] { ("sku", x.Sku), ("barcode", x.Barcode) })
        {
            var a = (await (await shop.OwnerNow()).Get($"/inventory?q={code}&by={by}")).Ok();
            Assert.Equal((1, 16_000), ((int)a["total"]!, (long)a["rows"][0]!["onHand"]!));
            Assert.Equal((20_000, 3_000), ((long)a["moves"][0]!["added"]!, (long)a["moves"][0]!["sold"]!));
        }
        Assert.Equal(0, (int)(await (await shop.OwnerNow()).Get($"/inventory?q={x.Barcode}&by=sku")).Ok()["total"]!);
    }

    [Fact]
    public async Task An_item_shows_the_stock_of_the_same_store_as_the_list()
    {
        var owner = await shop.OwnerNow();
        var v = await shop.Product(stock: 7000, rfid: true);
        (await owner.Post("/stock/adjust", new { storeId = shop.Islamabad, variantId = v, qty = 3000, reason = "Found" })).Ok();
        var id = await shop.Query<Guid>("SELECT ProductId FROM Variants WHERE Id = @v", ("@v", v));
        var sku = await shop.Query<string>("SELECT Sku FROM Variants WHERE Id = @v", ("@v", v));
        foreach (var (store, left) in new[] { ($"storeId={shop.Lahore}", 7000), ($"storeId={shop.Islamabad}", 3000), ("", 10_000) })
        {
            var listed = (await owner.Get($"/inventory?q={sku}&by=code&{store}")).Ok()["rows"]![0]!;
            var opened = (await owner.Get($"/products/{id}/figures?{store}")).Ok().Body![0]!;
            Assert.Equal((left, left), ((int)listed["onHand"]!, (int)opened["onHand"]!));
            Assert.Equal(((int)listed["epcs"]!, (string?)listed["epc"]), ((int)opened["epcs"]!, (string?)opened["epc"]));
            var stores = opened["stores"]!.AsArray().ToDictionary(s => (Guid)s!["id"]!, s => (int)s!["onHand"]!);
            Assert.Equal((7000, 3000), (stores[shop.Lahore], stores[shop.Islamabad]));
        }
        // Someone of one store sees that store only, whatever is asked for.
        var keeper = (await shop.Office("Stock keeper", shop.Islamabad)).Http;
        var own = (await keeper.Get($"/products/{id}/figures")).Ok().Body![0]!;
        Assert.Equal(3000, (int)own["onHand"]!);
        Assert.Equal(shop.Islamabad, (Guid)Assert.Single(own["stores"]!.AsArray())!["id"]!);
        Assert.NotEqual(200, (int)(await keeper.Get($"/products/{id}/figures?storeId={shop.Lahore}")).Status);
    }

    [Fact]
    public async Task Part_of_a_code_or_a_name_offers_what_it_may_be()
    {
        var (a, b) = (await Item(1), await Item(2));
        var some = await Check("Green tea");
        Assert.Null(some.Body!["item"]);
        Assert.Contains(some["like"].AsArray(), l => (string)l!["sku"]! == a.Sku);
        Assert.Contains(some["like"].AsArray(), l => (string)l!["sku"]! == b.Sku);
        Assert.Equal(b.Sku, (string)(await Check(b.Sku[..^1]))["item"]["sku"]!); // only one fits
        var none = await Check("NOTHING-LIKE-THIS");
        Assert.Null(none.Body!["item"]);
        Assert.Empty(none["like"].AsArray());
        (await (await shop.OwnerNow()).Get("/inventory/check?code=%20")).Is(400, "code.needed");
    }

    [Fact]
    public async Task Someone_of_one_store_checks_that_store_only()
    {
        var x = await Item(4);
        var keeper = (await shop.Office("Stock keeper", shop.Islamabad)).Http;
        var a = (await keeper.Get("/inventory/check?code=" + x.Sku)).Ok();
        var only = Assert.Single(a["stores"].AsArray())!;
        Assert.Equal((shop.Islamabad, 0), ((Guid)only["id"]!, (long)only["left"]!));
        Assert.Equal(0, (int)a["item"]["epcs"]!);
        Assert.Null(a.Body!["item"]!["epc"]);
        (await keeper.Get($"/inventory/check?code={x.Sku}&storeId={shop.Lahore}")).Is(403, "store.denied");
        (await shop.NewBrowser().Get("/inventory/check?code=" + x.Sku)).Is(401, "auth.required");
    }

    [Fact]
    public async Task Open_pages_are_told_of_every_sale_and_every_change_to_the_stock()
    {
        var owner = await shop.OwnerNow();
        var x = await Item(5);
        var t = await shop.OpenTill(role: "Supervisor");
        async Task<string> Now() => (string)(await owner.Get("/live")).Ok()["version"]!;
        async Task Moves(string what, Func<Task> act, bool moves = true) { var before = await Now(); await act(); Assert.True(moves == (before != await Now()), what); }

        await Moves("a sale", async () => Assert.Equal("done", (string?)(await t.Sync("sale", t.Sale([(x.Variant, 1000, 11800, 1800)])))["status"]));
        await Moves("stock taken out", async () => (await owner.Post("/stock/adjust", new { storeId = shop.Lahore, variantId = x.Variant, qty = -1000, reason = "Damaged" })).Ok());
        await Moves("a new item", () => Item(1));
        await Moves("looking", async () => (await owner.Get("/stock?q=" + x.Sku)).Ok(), moves: false);
        await Moves("a refused change", async () => Assert.NotEqual(200, (int)(await owner.Post("/stock/adjust", new { storeId = shop.Lahore, variantId = x.Variant, qty = 0, reason = "" })).Status), moves: false);
        (await shop.NewBrowser().Get("/live")).Is(401, "auth.required");
    }

    [Fact]
    public async Task The_stock_list_comes_in_pages_as_small_as_the_screen_asks_for()
    {
        var owner = await shop.OwnerNow();
        for (var i = 0; i < 3; i++) await Item(1);
        async Task<(int Total, string[] Ids)> Page(string ask)
        {
            var a = (await owner.Get("/stock?" + ask)).Ok();
            return ((int)a["total"]!, [.. a["rows"].AsArray().Select(r => (string)r!["id"]! + (string)r["storeId"]!)]);
        }
        var (total, first) = await Page("size=2");
        var (same, second) = await Page("size=2&page=1");
        Assert.Equal((total, 2, 2), (same, first.Length, second.Length));
        Assert.Empty(first.Intersect(second));
        var both = (await Page("size=4")).Ids;
        Assert.Equal(first.Concat(second), both);
        Assert.Empty((await Page("size=2&page=2000000000")).Ids);
        Assert.True((await Page("size=100000")).Ids.Length <= 100); // never more than the server's own page
        Assert.Single((await Page("size=0")).Ids);
    }

    [Fact]
    public async Task A_new_item_comes_in_with_the_epc_of_every_piece_or_not_at_all()
    {
        var owner = await shop.OwnerNow();
        string New() => "E280" + Guid.NewGuid().ToString("N")[..20].ToUpperInvariant();
        var (a, b, c) = (New(), New(), New());
        async Task<Answer> Add(string sku, int stock, string[]? epcs, bool give = false) => await owner.Post("/products", new
        {
            name = "Upload " + sku, categoryId = shop.Category, taxRateId = shop.Gst, kind = "standard", unit = "pc", soldByWeight = false, trackExpiry = false, trackRfid = true, active = true, giveEpcs = give, stockStoreId = shop.Lahore,
            variants = new[] { new { label = "", sku, barcode = "B" + sku, price = 11800, cost = 5000, reorderPoint = 0, reorderQty = 0, inStock = stock * 1000, active = true, tags = epcs } },
        });
        string Sku() => "UP-" + Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        async Task<bool> There(string sku) => (await owner.Post("/products/known", new { codes = new[] { sku } })).Ok().Body!.AsArray().Count > 0;

        var (short1, twice, good, taken, rest) = (Sku(), Sku(), Sku(), Sku(), Sku());
        var few = await Add(short1, 2, [a]);
        few.Is(400, "epc.needed");
        Assert.Contains("1 of 2 read", few.Body!["title"]!.ToString());
        (await Add(twice, 2, [a, a])).Is(400, "epc.twice");
        Assert.False(await There(short1) || await There(twice)); // nothing of it was kept

        Assert.Equal(2, (int)(await Add(good, 2, [a, b])).Ok()["epcs"]!);
        var used = await Add(taken, 1, [a]);
        used.Is(400, "receive.tag");
        Assert.Contains("belongs to Upload " + good, used.Body!["title"]!.ToString());
        Assert.False(await There(taken));
        Assert.Equal(3, (int)(await Add(rest, 3, [c], give: true)).Ok()["epcs"]!); // one was read, the system gives two

        // The check before an upload: by SKU or barcode, in any case, with what is in stock.
        var known = (await owner.Post("/products/known", new { codes = new[] { good.ToLowerInvariant(), "B" + rest, "NOT-THERE" } })).Ok().Body!.AsArray();
        Assert.Equal([(good, 2000L), (rest, 3000L)], known.Select(k => ((string)k!["sku"]!, (long)k["onHand"]!)).OrderBy(k => k.Item1 == rest));
        Assert.All(known, k => Assert.Equal((shop.Lahore, (long)k!["onHand"]!), ((Guid)k["stores"]!.AsArray().Single()!["storeId"]!, (long)k["stores"]![0]!["onHand"]!)));
        var look = (await owner.Post("/rfid/look", new { epcs = new[] { a, New() } })).Ok().Body!.AsArray();
        Assert.Equal([false, true], look.Select(t => (bool)t!["free"]!));
    }

    [Fact]
    public async Task An_items_photo_has_an_address_that_changes_with_it()
    {
        var owner = await shop.OwnerNow();
        var x = await Item(1, "data:image/jpeg;base64," + Pixel);
        async Task<string?> At() => (string?)(await owner.Get($"/inventory?q={x.Sku}&by=sku")).Ok()["rows"][0]!["photo"];
        var first = await At();
        Assert.NotNull(first);
        Assert.Equal(first, (string?)(await Check(x.Sku))["item"]["photo"]);
        Assert.Equal(first, (string?)(await owner.Get($"/stock?q={x.Sku}&by=sku")).Ok()["rows"][0]!["photo"]); // the Stock page shows the same one
        var r = (await owner.Get("/photos/" + x.Product)).Raw;
        Assert.Equal((HttpStatusCode.OK, "image/jpeg"), (r.StatusCode, r.Content.Headers.ContentType!.MediaType));
        Assert.Equal(Convert.FromBase64String(Pixel), await r.Content.ReadAsByteArrayAsync());
        Assert.Contains("private", r.Headers.CacheControl!.ToString());
        Assert.Equal("nosniff", r.Headers.GetValues("X-Content-Type-Options").Single());

        await Task.Delay(20);
        var full = (await owner.Get("/products/" + x.Product)).Ok().Body!.AsObject();
        full["picture"] = "data:image/png;base64,iVBORw0KGgo=";
        (await owner.Put("/products/" + x.Product, full)).Ok();
        Assert.NotEqual(first, await At());
        Assert.Equal("image/png", (await owner.Get("/photos/" + x.Product)).Raw.Content.Headers.ContentType!.MediaType);

        // What is kept is the small file itself. A photo that was not made small, or that is no picture, is refused.
        Assert.Equal(8, await shop.Query<long>("SELECT DATALENGTH(Data) FROM Photos WHERE OwnerId = @p", ("@p", x.Product)));
        string Jpeg(int size) => "data:image/jpeg;base64," + Convert.ToBase64String([0xFF, 0xD8, 0xFF, .. new byte[size - 3]]);
        foreach (var size in new[] { 5 * 1024 + 1, 5 * 1024 + 40, 30_000 }) { full["picture"] = Jpeg(size); (await owner.Put("/products/" + x.Product, full)).Is(400, "photo.big"); }
        full["picture"] = Jpeg(5 * 1024); // 5 KB is the most
        (await owner.Put("/products/" + x.Product, full)).Ok();
        full["picture"] = "data:image/jpeg;base64," + Convert.ToBase64String("<script>"u8);
        (await owner.Put("/products/" + x.Product, full)).Is(400, "photo.kind");

        // Only items' photos are given out here. A client's photo is personal.
        var client = (Guid)(await owner.Post("/customers", new { firstName = "Face", phone = "0300" + Random.Shared.Next(1_000_000, 9_999_999), picture = "data:image/jpeg;base64," + Pixel })).Ok()["id"]!;
        Assert.Equal(HttpStatusCode.NotFound, (await owner.Get("/photos/" + client)).Status);
        (await shop.NewBrowser().Get("/photos/" + x.Product)).Is(401, "auth.required");
    }

    [Fact]
    public async Task Two_people_with_one_list_do_not_read_the_same_item()
    {
        var (one, two) = (await shop.OwnerNow(), await shop.OwnerNow());
        var (mine, theirs, x, y) = (Guid.NewGuid(), Guid.NewGuid(), "RN-" + Guid.NewGuid().ToString("N")[..8], "RN-" + Guid.NewGuid().ToString("N")[..8]);
        async Task<string[]> Tell(Browser who, Guid window, string code) => [.. (await who.Post("/products/reading", new { window, code })).Ok().Body!.AsArray().Select(b => (string)b!["code"]!).Where(c => c.StartsWith("RN-"))];
        Assert.Empty(await Tell(one, mine, x));
        Assert.Equal([x.ToUpperInvariant()], await Tell(two, theirs, x.ToUpperInvariant())); // it is taken, however it is written
        Assert.Equal([x.ToUpperInvariant()], await Tell(two, theirs, y));
        Assert.Equal([y.ToUpperInvariant()], await Tell(one, mine, x)); // still mine
        Assert.Equal([y.ToUpperInvariant()], await Tell(one, mine, "")); // finished with it
        Assert.Empty(await Tell(two, theirs, x));
        Assert.Equal([x.ToUpperInvariant()], await Tell(one, mine, ""));
        Assert.Empty(await Tell(two, theirs, ""));
        (await one.Post("/products/reading", new { window = mine, code = new string((char)65, 201) })).Is(400, "import.code");
        (await one.Post("/products/reading", new { window = mine })).Is(400, "import.code");
    }

    [Fact]
    public void An_item_is_free_again_when_its_reader_is_gone()
    {
        var clock = new Later();
        var now = new SmaRetail.Services.ReadingNow(clock);
        var (a, b) = (Guid.NewGuid(), Guid.NewGuid());
        Assert.Empty(now.Tell(a, a, "Ali", "X"));
        clock.Now = clock.Now.AddSeconds(19);
        Assert.Equal("Ali", Assert.Single(now.Tell(b, b, "Sana", "X")).Name);
        clock.Now = clock.Now.AddSeconds(2);
        Assert.Empty(now.Tell(b, b, "Sana", "X"));
        Assert.Equal("Sana", Assert.Single(now.Tell(a, a, "Ali", "X")).Name);
    }

    private sealed class Later : TimeProvider { public DateTimeOffset Now = new(2026, 12, 23, 9, 0, 0, TimeSpan.Zero); public override DateTimeOffset GetUtcNow() => Now; }
}
