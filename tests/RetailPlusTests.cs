using System.Text.Json.Nodes;
using SmaRetail.Domain;

namespace SmaRetail.Tests;

/// <summary>What Retail Plus kept about clients, items, orders and invoices, and what each of it does.</summary>
public class RetailPlusTests(Shop shop) : IClassFixture<Shop>
{
    private static readonly Random Any = new();
    private static string Phone() => "0300" + Any.NextInt64(1_000_000, 9_999_999);
    private async Task<Guid> Client(object? more = null)
    {
        var body = JsonObject("firstName", "Sana", "lastName", "Malik " + Guid.NewGuid().ToString("N")[..6], "phone", Phone(), "creditLimit", 100_000_00);
        if (more is not null) foreach (var (k, v) in System.Text.Json.JsonSerializer.SerializeToNode(more)!.AsObject()) body[k] = v?.DeepClone();
        return (Guid)(await (await shop.OwnerNow()).Post("/customers", body)).Ok()["id"]!;
    }
    private static JsonObject JsonObject(params object[] pairs)
    {
        var o = new JsonObject();
        for (var i = 0; i < pairs.Length; i += 2) o[(string)pairs[i]] = JsonValue.Create(pairs[i + 1]);
        return o;
    }
    private async Task<(Guid Product, Guid Variant, JsonNode Full)> Item(Action<JsonObject>? product = null, Action<JsonObject>? variant = null)
    {
        var owner = await shop.OwnerNow();
        var v = JsonObject("label", "", "sku", "", "price", 11800L, "cost", 5000L, "reorderPoint", 0, "reorderQty", 0, "active", true, "inStock", 10_000L);
        variant?.Invoke(v);
        var p = JsonObject("name", "Item " + Guid.NewGuid().ToString("N")[..8], "categoryId", shop.Category, "taxRateId", shop.Gst, "kind", "standard", "unit", "pc", "soldByWeight", false, "trackExpiry", false, "trackRfid", true, "active", true, "stockStoreId", shop.Lahore);
        p["variants"] = new JsonArray(v);
        product?.Invoke(p);
        var id = (Guid)(await owner.Post("/products", p)).Ok()["id"]!;
        var full = (await owner.Get($"/products/{id}")).Ok().Body!;
        return (id, (Guid)full["variants"]![0]!["id"]!, full);
    }
    private static string Flags(JsonNode r) => (string)r["flags"]!;
    private async Task<JsonNode> Owner(string path) => (await (await shop.OwnerNow()).Get(path)).Ok().Body!;
    private async Task<long> Balance(Guid c) => await shop.Query<long>("SELECT Balance FROM Customers WHERE Id = @c", ("@c", c));
    private async Task<long> Owed(Guid c) => await shop.Query<long>("SELECT coalesce(sum(Due + Penalty), 0) FROM Sales WHERE CustomerId = @c AND Voided = 0", ("@c", c));
    private async Task<Guid> Account() => (Guid)(await Owner("/money/accounts"))[0]!["id"]!;

    // ---------- clients ----------

    [Fact]
    public async Task A_client_keeps_every_column_of_the_old_file()
    {
        var phone = Phone();
        var sent = new
        {
            firstName = "Ayesha", lastName = "Khan", title = "Ms", company = "Khan Traders", address1 = "12 Mall Road", address2 = "Floor 2", city = "Lahore", state = "Punjab", zip = "54000", country = "Pakistan",
            phone, ext = "12", fax = "042111", mobile = "0321" + phone[4..], email = "ayesha@example.com", website = "www.example.com", clientType = "Wholesale", birthday = "1990-05-17", lastMailing = "2026-01-02", flagged = true,
            exemptTax1 = true, exemptTax2 = false, priceLevel = 3, discountBp = 750, creditLimit = 5_000_00, points = 40, expiry = "08/27", shipTo = "Warehouse 4", notes = "Calls on Mondays",
        };
        var id = await Client(sent);
        var got = await Owner($"/customers/{id}");
        foreach (var (k, v) in System.Text.Json.JsonSerializer.SerializeToNode(sent)!.AsObject()) Assert.Equal(v!.ToJsonString(), got[k]!.ToJsonString());
        Assert.Equal("Ayesha Khan", (string)got["name"]!);
        Assert.NotEqual("", (string)got["accountNo"]!);
        var row = (await Owner($"/clients?q={phone}&sort=last&desc=true"))["rows"]![0]!;
        Assert.Equal(("Khan", "Khan Traders", 3), ((string)row["lastName"]!, (string)row["company"]!, (int)row["priceLevel"]!));

        // Only what was sent changes.
        (await (await shop.OwnerNow()).Put($"/customers/{id}", new { city = "Karachi" })).Ok();
        got = await Owner($"/customers/{id}");
        Assert.Equal(("Karachi", "Khan Traders", 750), ((string)got["city"]!, (string)got["company"]!, (int)got["discountBp"]!));
    }

    [Fact]
    public async Task Nonsense_is_refused()
    {
        var owner = await shop.OwnerNow();
        (await owner.Post("/customers", new { firstName = "X", phone = Phone(), website = "javascript:alert(1)" })).Is(400, "customer.website");
        (await owner.Post("/customers", new { firstName = "X", phone = Phone(), picture = "data:text/html;base64,PGI+" })).Is(400, "photo.kind");
        (await owner.Post("/customers", new { firstName = "X", phone = Phone(), priceLevel = 5 })).Is(400, "customer.level");
        (await owner.Post("/customers", new { phone = Phone() })).Is(400, "field.required");
    }

    [Fact]
    public async Task Find_Client_at_the_till_shows_everything_but_saves_no_addresses_on_it()
    {
        var till = await shop.OpenTill();
        var id = await Client(new { firstName = "Sana", lastName = "Iqbal", email = "sana@example.com", phone = Phone(), address1 = "9 Garden Town", city = "Multan", birthday = "1988-02-03", creditLimit = 2_000_00 });
        var row = (await till.Http.Get($"/till/customers/details?ids={id},nonsense,{Guid.NewGuid()}")).Ok().Body!.AsArray().Single()!;
        Assert.Equal(("Multan", "9 Garden Town", "1988-02-03", 2_000_00), ((string)row["city"]!, (string)row["address1"]!, (string)row["birthday"]!, (int)row["creditLeft"]!));
        Assert.Null(row["notes"]);

        var saved = (await till.Http.Get("/till/data")).Ok()["catalog"]!["customers"]!.AsArray().Single(c => (Guid)c!["id"]! == id)!;
        Assert.Equal(("Sana", "Iqbal", "sana@example.com"), ((string)saved["firstName"]!, (string)saved["lastName"]!, (string)saved["email"]!));
        Assert.Null(saved["address1"]);
        Assert.Null(saved["birthday"]);
        Assert.NotEqual(System.Net.HttpStatusCode.OK, (await shop.NewBrowser().Get($"/till/customers/details?ids={id}")).Status);
    }

    [Fact]
    public async Task A_cashier_can_write_down_a_client_but_not_their_prices_or_credit()
    {
        var till = await shop.OpenTill();
        var made = (await till.Http.Post("/till/customers", new { firstName = "Bilal", lastName = "Ahmed", company = "Ahmed and Sons", city = "Lahore", phone = Phone() })).Ok();
        var id = (Guid)made["id"]!;
        Assert.Equal("Ahmed and Sons", (string)(await till.Http.Get($"/till/customers/{id}")).Ok()["client"]["company"]!);
        (await till.Http.Put($"/till/customers/{id}", new { priceLevel = 4 })).Is(403, "auth.denied");
        (await till.Http.Put($"/till/customers/{id}", new { creditLimit = 100 })).Is(403, "auth.denied");
        (await till.Http.Put($"/till/customers/{id}", new { exemptTax1 = true })).Is(403, "auth.denied");
        (await till.Http.Put($"/till/customers/{id}", new { address1 = "5 Canal View" })).Ok();
    }

    [Fact]
    public async Task Price_level_usual_discount_and_tax_exemption_need_no_approval()
    {
        var till = await shop.OpenTill();
        var (_, v, _) = await Item(variant: x => { x["price2"] = 10_000L; x["price3"] = 9_000L; });
        var plain = await Client();
        var special = await Client(new { priceLevel = 2, discountBp = 1000, exemptTax1 = true });
        // The level 2 price is theirs. For anyone else it is a changed price.
        Assert.Equal("", Flags(await till.Sync("sale", till.Sale([(v, 1000, 10_000, 1800)], customer: special))));
        Assert.Contains("price", Flags(await till.Sync("sale", till.Sale([(v, 1000, 10_000, 1800)], customer: plain))));
        Assert.Contains("price", Flags(await till.Sync("sale", till.Sale([(v, 1000, 9_000, 1800)], customer: special))));
        // Ten percent off is usual for them, eleven is not.
        Assert.Equal("", Flags(await till.Sync("sale", till.Sale([(v, 1000, 10_000, 1800)], customer: special, cartDiscountBp: 1000))));
        Assert.Contains("discount", Flags(await till.Sync("sale", till.Sale([(v, 1000, 10_000, 1800)], customer: special, cartDiscountBp: 1100))));
        // Free of tax: the price without the tax inside it.
        Assert.Equal("", Flags(await till.Sync("sale", till.Sale([(v, 1000, Pricing.WithoutTax(11_800, 1800), 0)], customer: special))));
        Assert.Contains("tax", Flags(await till.Sync("sale", till.Sale([(v, 1000, Pricing.WithoutTax(11_800, 1800), 0)], customer: plain))));
    }

    // ---------- items ----------

    [Fact]
    public async Task An_item_keeps_every_column_of_the_old_file()
    {
        var owner = await shop.OwnerNow();
        var supplier = (Guid)(await owner.Post("/suppliers", new { company = "Packers " + Guid.NewGuid().ToString("N")[..6], firstName = "Ali", lastName = "Raza", city = "Karachi", accountNo = "77" })).Ok()["id"]!;
        var (_, other, _) = await Item();
        var (box, boxItem, _) = await Item(variant: x => x["caseQty"] = 12_000L);
        var (id, v, full) = await Item(
            p => { p["subCategory"] = "Footwear"; p["saleMessage"] = "Offer socks"; p["receiptMessage"] = "Wipe with a dry cloth"; p["notes"] = "Runs small"; p["suppliers"] = new JsonArray(JsonObject("supplierId", supplier, "code", "PK-9", "cost", 4800L)); },
            x =>
            {
                foreach (var (k, n) in new[] { ("price2", 11_000L), ("price3", 10_500L), ("price4", 10_000L), ("break2", 6_000L), ("break3", 12_000L), ("break4", 24_000L), ("baseStock", 20_000L), ("shipWeight", 450L), ("commission", 250L), ("maxCommission", 900L), ("salePrice", 9_900L) }) x[k] = n;
                x["label"] = "42"; x["bin"] = "Aisle B"; x["commissionType"] = "price"; x["bonusBuy"] = 2; x["bonusGet"] = 1; x["caseId"] = boxItem; x["substituteId"] = other; x["tagAlongId"] = other;
            });
        var got = full["variants"]![0]!;
        Assert.Equal((11_000, 24_000, 20_000, 450, 250, 900), ((long)got["price2"]!, (long)got["break4"]!, (long)got["baseStock"]!, (long)got["shipWeight"]!, (long)got["commission"]!, (long)got["maxCommission"]!));
        Assert.Equal(("42", "Aisle B", "price"), ((string)got["label"]!, (string)got["bin"]!, (string)got["commissionType"]!));
        Assert.Equal((9_900, 2, 1), ((long)got["sale"]!["price"]!, (int)got["bonus"]!["buyQty"]!, (int)got["bonus"]!["getQty"]!));
        Assert.Equal((boxItem, other, other), ((Guid)got["case"]!["id"]!, (Guid)got["substitute"]!["id"]!, (Guid)got["tagAlong"]!["id"]!));
        Assert.Equal(("Footwear", "Offer socks", "Wipe with a dry cloth"), ((string)full["subCategory"]!, (string)full["saleMessage"]!, (string)full["receiptMessage"]!));
        Assert.Equal("PK-9", (string)full["suppliers"]![0]!["code"]!);
        Assert.Equal(10, (int)got["epcs"]!); // every piece has its EPC

        var sku = (string)got["sku"]!;
        var row = (await Owner($"/inventory?q={sku}&by=code"))["rows"]![0]!;
        Assert.Equal((10, "PK-9", "Footwear", 10_000), ((int)row["epcs"]!, (string)row["supplierCode"]!, (string)row["subCategory"]!, (long)row["onHand"]!));
        foreach (var sort in new[] { "code", "dept", "supplier", "category", "size", "stock", "price", "cost", "barcode", "bin", "updated", "name" })
            Assert.True((int)(await Owner($"/inventory?sort={sort}&desc=true&take=3"))["total"]! > 2);
        Assert.Equal(12, (await Owner($"/products/{id}/figures"))[0]!["months"]!.AsArray().Count);

        // "Del" hides it everywhere and loses nothing.
        (await owner.Post($"/inventory/{v}/active", new { active = false })).Ok();
        Assert.Equal(0, (int)(await Owner($"/inventory?q={sku}&by=code"))["total"]!);
        Assert.Equal(1, (int)(await Owner($"/inventory?q={sku}&by=code&show=off"))["total"]!);
        Assert.NotEqual(box, id);
    }

    [Fact]
    public async Task A_new_selection_takes_the_place_of_the_old_one()
    {
        var owner = await shop.OwnerNow();
        async Task<List<Guid>> Ticked(string path) { var d = (await owner.Get($"{path}{(path.Contains('?') ? "&" : "?")}show=flagged&take=500")).Ok().Body!; var ids = d["rows"]!.AsArray().Select(r => (Guid)r!["id"]!).Order().ToList(); Assert.Equal(ids.Count, (int)d["ticked"]!); return ids; }
        var (_, a, _) = await Item(); var (_, b, _) = await Item(); var (_, c, _) = await Item();
        foreach (var (kind, path, ids) in new[] { ("items", "/inventory", new[] { a, b, c }), ("clients", "/clients", new[] { await Client(new { firstName = "Tick", lastName = "One" }), await Client(new { firstName = "Tick", lastName = "Two" }), await Client(new { firstName = "Tick", lastName = "Three" }) }) })
        {
            (await owner.Post("/flags", new { kind, on = true, ids = ids[..2], only = true })).Ok();
            Assert.Equal(ids[..2].Order(), await Ticked(path));
            (await owner.Post("/flags", new { kind, on = true, ids = ids[1..], only = true })).Ok();
            Assert.Equal(ids[1..].Order(), await Ticked(path));
            (await owner.Post("/flags", new { kind, on = true, only = true })).Is(400, "flags.only");
            (await owner.Post("/flags", new { kind, on = false })).Ok();
            Assert.Empty(await Ticked(path));
        }
    }

    [Fact]
    public async Task Selected_clients_are_deleted_together()
    {
        var owner = await shop.OwnerNow();
        var ids = new[] { await Client(new { firstName = "Gone", lastName = "Together1" }), await Client(new { firstName = "Gone", lastName = "Together2" }) };
        (await owner.Post("/flags", new { kind = "clients", on = true, ids, only = true })).Ok();
        Assert.Equal(404, (int)(await owner.Post("/clients/active", new { active = false, ids = new[] { ids[0], Guid.NewGuid() } })).Status);
        Assert.Equal(2, (int)(await owner.Get("/clients?q=Together&ticked=true")).Ok()["total"]!); // one was wrong, so nobody went
        (await owner.Post("/clients/active", new { active = false, ids })).Ok();
        Assert.Equal(0, (int)(await owner.Get("/clients?q=Together")).Ok()["total"]!);
        Assert.Equal(2, (int)(await owner.Get("/clients?q=Together&show=off")).Ok()["total"]!);
        (await owner.Post("/clients/active", new { active = true, ids })).Ok();
        Assert.Equal(2, (int)(await owner.Get("/clients?q=Together")).Ok()["total"]!);
    }

    [Fact]
    public async Task Ticked_items_are_deleted_together_and_can_come_back()
    {
        var owner = await shop.OwnerNow();
        async Task<int> Find(Guid v, string show = "") => (int)(await owner.Get($"/inventory?q={(string)(await owner.Get($"/inventory?take=500&show={show}")).Ok()["rows"]!.AsArray().First(r => (Guid)r!["id"]! == v)!["sku"]!}&by=sku&show={show}")).Ok()["total"]!;
        var (_, a, _) = await Item(variant: x => x["inStock"] = 3_000L);
        var (_, b, _) = await Item();
        var (_, c, _) = await Item();
        (await owner.Post("/flags", new { kind = "items", on = true, ids = new[] { a, b } })).Ok();
        var all = (await owner.Get("/inventory?show=flagged&take=500")).Ok()["rows"]!.AsArray().Select(r => (Guid)r!["id"]!).ToList();
        Assert.Contains(a, all); Assert.Contains(b, all); Assert.DoesNotContain(c, all);

        // One that does not exist: then none of them goes.
        Assert.Equal(404, (int)(await owner.Post("/inventory/active", new { active = false, ids = new[] { a, Guid.NewGuid() } })).Status);
        Assert.Equal(1, await Find(a));
        (await owner.Post("/inventory/active", new { active = false, ids = Array.Empty<Guid>() })).Is(400, "items.many");

        // Before that it is told what every store still has, also a store that is not being looked at.
        (await owner.Post("/stock/adjust", new { storeId = shop.Islamabad, variantId = b, qty = 2000, reason = "Found" })).Ok();
        var left = (await owner.Post("/inventory/left", new { ids = new[] { a, b } })).Ok().Body!.AsArray();
        Assert.Equal([(b, 10_000L), (a, 3_000L), (b, 2_000L)], left.Select(l => ((Guid)l!["variantId"]!, (long)l["onHand"]!)).OrderByDescending(l => l.Item2));
        Assert.Equal(2, left.Select(l => (string)l!["store"]!).Distinct().Count());

        Assert.Equal(2, (int)(await owner.Post("/inventory/active", new { active = false, ids = new[] { a, b } })).Ok()["changed"]!);
        Assert.Equal(1, await Find(a, "off")); Assert.Equal(1, await Find(b, "off")); Assert.Equal(1, await Find(c));
        // The ticks went with them, so putting back asks for new ones.
        Assert.DoesNotContain((await owner.Get("/inventory?show=off&ticked=true&take=500")).Ok()["rows"]!.AsArray(), r => (Guid)r!["id"]! == a);
        (await owner.Post("/flags", new { kind = "items", on = true, ids = new[] { a } })).Ok();
        Assert.Contains((await owner.Get("/inventory?show=off&ticked=true&take=500")).Ok()["rows"]!.AsArray(), r => (Guid)r!["id"]! == a);

        (await owner.Post("/inventory/active", new { active = true, ids = new[] { a, b } })).Ok();
        var back = (await owner.Get("/inventory?take=500")).Ok()["rows"]!.AsArray().First(r => (Guid)r!["id"]! == a)!;
        Assert.Equal((0, false), ((long)back["onHand"]!, (bool)back["flagged"]!)); // its stock went when it was deleted
    }

    [Fact]
    public async Task Buying_more_gets_the_next_price()
    {
        var till = await shop.OpenTill();
        var (_, v, _) = await Item(variant: x => { x["price2"] = 10_000L; x["break2"] = 5_000L; x["inStock"] = 50_000L; });
        Assert.Contains("price", Flags(await till.Sync("sale", till.Sale([(v, 4000, 10_000, 1800)]))));
        Assert.Equal("", Flags(await till.Sync("sale", till.Sale([(v, 5000, 10_000, 1800)]))));
    }

    [Fact]
    public async Task An_empty_shelf_opens_a_case()
    {
        var till = await shop.OpenTill();
        var (_, box, _) = await Item(variant: x => { x["caseQty"] = 12_000L; x["inStock"] = 2_000L; });
        var (_, one, _) = await Item(variant: x => { x["caseId"] = box; x["inStock"] = 1_000L; });
        Assert.Equal("", Flags(await till.Sync("sale", till.Sale([(one, 3000, 11800, 1800)]))));
        Assert.Equal((1_000, 10_000), (await shop.OnHand(box), await shop.OnHand(one)));
        // The EPCs followed: ten pieces and one case.
        Assert.Equal(10, await shop.Query<long>("SELECT count(*) FROM RfidTags WHERE VariantId = @v AND Status = 'in-stock'", ("@v", one)));
        Assert.Equal(1, await shop.Query<long>("SELECT count(*) FROM RfidTags WHERE VariantId = @v AND Status = 'in-stock'", ("@v", box)));
    }

    [Fact]
    public async Task Commission_is_kept_with_the_line()
    {
        var till = await shop.OpenTill();
        var (_, v, _) = await Item(variant: x => { x["commissionType"] = "price"; x["commission"] = 1000L; x["maxCommission"] = 500L; });
        var sale = till.Sale([(v, 2000, 11800, 1800)]);
        await till.Sync("sale", sale);
        Assert.Equal(1000, await shop.Query<long>("SELECT Commission FROM SaleLines WHERE SaleId = @s", ("@s", (Guid)sale["id"]!))); // 10% of 200 is 20, but at most 5 on each
    }

    [Fact]
    public async Task The_EPCs_always_match_the_stock()
    {
        var till = await shop.OpenTill();
        var (_, v, _) = await Item();
        async Task<(long Stock, long Epcs)> Now() => (await shop.OnHand(v) / 1000, await shop.Query<long>("SELECT count(*) FROM RfidTags WHERE VariantId = @v AND Status = 'in-stock'", ("@v", v)));
        Assert.Equal((10, 10), await Now());
        var sale = till.Sale([(v, 3000, 11800, 1800)]);
        await till.Sync("sale", sale);
        Assert.Equal((7, 7), await Now());
        // The till's list says which EPCs were only guessed.
        var row = (await till.Http.Get("/till/sales?q=" + (string)sale["receiptNo"]!)).Ok().Body![0]!;
        Assert.Equal(3, row["lines"]![0]!["guessed"]!.AsArray().Count);
        (await (await shop.OwnerNow()).Post("/stock/adjust", new { storeId = shop.Lahore, variantId = v, qty = 4000, reason = "Found" })).Ok();
        Assert.Equal((11, 11), await Now());
        (await (await shop.OwnerNow()).Post("/stock/adjust", new { storeId = shop.Lahore, variantId = v, qty = -2000, reason = "Broken" })).Ok();
        Assert.Equal((9, 9), await Now());
    }

    [Fact]
    public async Task The_office_prints_a_receipt_again_as_the_till_did()
    {
        var till = await shop.OpenTill();
        var (_, v, _) = await Item();
        var sale = till.Sale([(v, 2000, 11800, 3600)]);
        await till.Sync("sale", sale);
        string no = (string)sale["receiptNo"]!, id = (string)sale["id"]!;
        var office = await shop.OwnerNow();
        var r = (await office.Get($"/sales/{id}/receipt")).Ok().Body!;
        var same = (await till.Http.Get("/till/sales?q=" + no)).Ok().Body![0]!;
        foreach (var f in (string[])["receiptNo", "kind", "soldAt", "total", "rounding", "tax", "discount", "cashier", "till"]) Assert.Equal(same[f]?.ToJsonString(), r["sale"]![f]?.ToJsonString());
        Assert.False(string.IsNullOrEmpty((string?)r["sale"]!["till"]));
        Assert.Equal((2000, 23600), ((long)r["sale"]!["lines"]![0]!["qty"]!, (long)r["sale"]!["lines"]![0]!["total"]!));
        Assert.Equal((await till.Http.Get("/till/data")).Ok().Body!["catalog"]!["store"]!.ToJsonString(), r["store"]!.ToJsonString());
        // What a shop pays for its goods is nobody's business but its own.
        Assert.DoesNotContain("cost", r.ToJsonString());
        // Its whole number finds it outside the dates on the screen, a part of it does not.
        Assert.Single((await office.Get($"/sales?from=2020-01-01&to=2020-01-02&q={no}")).Ok()["rows"].AsArray());
        Assert.Empty((await office.Get($"/sales?from=2020-01-01&to=2020-01-02&q={no[..^2]}")).Ok()["rows"].AsArray());
        (await till.Http.Get($"/sales/{id}/receipt")).Is(401, "auth.password");
    }

    [Fact]
    public async Task A_till_is_sent_only_the_stock_that_changed()
    {
        var till = await shop.OpenTill();
        var (_, v, _) = await Item();
        var first = (await till.Http.Get("/till/data")).Ok().Body!;
        Assert.Null((JsonNode?)first["stock"]!["only"]);
        Assert.Contains(first["stock"]!["made"]!.AsArray(), m => (Guid)m!["v"]! == v);
        await till.Sync("sale", till.Sale([(v, 1000, 11800, 1800)]));
        var next = (await till.Http.Get($"/till/data?catalog={first["catalogVersion"]}&stock={first["stockVersion"]}")).Ok().Body!;
        Assert.Equal([v], next["stock"]!["only"]!.AsArray().Select(x => (Guid)x!));
        Assert.Equal(9000, (long)next["stock"]!["levels"]![0]!["q"]!);
    }

    [Fact]
    public async Task Every_search_gives_what_begins_with_the_letters_alone()
    {
        var owner = await shop.OwnerNow();
        var till = await shop.OpenTill();
        var a = "Qy" + Guid.NewGuid().ToString("N")[..5]; // nobody else has these letters
        async Task<string[]> On(string path, string q, string name) => [.. ((await owner.Get(path + Uri.EscapeDataString(q))).Ok().Body is var r && r is JsonArray list ? list : r!["rows"]!.AsArray()).Select(x => (string)x![name]!).Order()];

        // A first name, a last name and a company count alike. "Shah" + the letters does not begin with them.
        var (one, two, three) = (await Client(new { firstName = a + "ab", lastName = "Khan" }), await Client(new { firstName = "Rashid", lastName = a + "ali" }), await Client(new { firstName = "Shah" + a, lastName = "Butt" }));
        Assert.Equal(["Rashid " + a + "ali", a + "ab Khan"], (await On("/clients?q=", a.ToLowerInvariant(), "name")).OrderBy(x => x[0] == 'R' ? 0 : 1));
        Assert.Equal(["Shah" + a + " Butt"], await On("/clients?q=", "shah" + a, "name"));
        Assert.Equal([a + "ab Khan"], await On("/clients?by=first&q=", a, "name"));
        Assert.Equal(2, (int)(await owner.Post("/flags", new { kind = "clients", on = true, q = a })).Ok()["changed"]!); // selected is what the list shows
        (await owner.Post("/flags", new { kind = "clients", on = false, q = a })).Ok();

        foreach (var company in new[] { a + " Traders", "New " + a + " Foods", "The" + a + "Mart" }) (await owner.Post("/suppliers", new { company, active = true })).Ok();
        Assert.Equal([a + " Traders"], await On("/suppliers/browse?q=", a, "company"));
        Assert.Equal(["New " + a + " Foods"], await On("/suppliers/browse?q=", a + " foo", "company"));
        Assert.Equal(["The" + a + "Mart"], await On("/suppliers/browse?q=", a + "mart", "company"));

        // Invoices and orders go by the client.
        var v = await shop.Product();
        foreach (var c in new[] { one, three }) await till.Sync("sale", till.Sale([(v, 1000, 11800, 1800)], "account", c));
        Assert.Equal(1, (int)(await Owner("/invoices?q=" + a))["total"]!);
        Assert.Equal(1, (int)(await Owner("/invoices?by=name&q=shah" + a))["total"]!);
        Assert.Equal(1, (int)(await owner.Post("/flags", new { kind = "invoices", on = true, q = a })).Ok()["changed"]!);
        foreach (var name in new[] { a + "ab", "Shah" + a }) (await owner.Post("/customer-orders", new { variantId = v, qty = 1000, name, storeId = shop.Lahore })).Ok();
        Assert.Equal([a + "ab"], await On($"/customer-orders?storeId={shop.Lahore}&q=", a, "name"));
        Assert.Equal(["Shah" + a], await On($"/customer-orders?storeId={shop.Lahore}&q=", "shah" + a, "name"));

        // The pieces with an EPC, by the item's name.
        foreach (var name in new[] { a + " soap", "Bath" + a })
        {
            (await owner.Post("/products", new { name, categoryId = shop.Category, taxRateId = shop.Gst, kind = "standard", unit = "pc", soldByWeight = false, trackExpiry = false, trackRfid = true, active = true, variants = new[] { new { label = "", sku = "", price = 11800, cost = 5000, reorderPoint = 0, reorderQty = 0, active = true } } })).Ok();
            var item = (Guid)(await owner.Get("/variants?q=" + Uri.EscapeDataString(name))).Ok().Body![0]!["id"]!;
            (await owner.Post("/rfid/link", new { variantId = item, storeId = shop.Lahore, epcs = new[] { Shop.Epc() }, addStock = true })).Ok();
        }
        foreach (var by in new[] { "", "name" })
        {
            Assert.Equal([a + " soap"], await On($"/rfid/tags?by={by}&q=", a, "name"));
            Assert.Equal(["Bath" + a], await On($"/rfid/tags?by={by}&q=", "bath" + a, "name"));
        }

        foreach (var (fullName, n) in new[] { (a + " Tariq", 1), ("Ghulam" + a, 2) }) (await owner.Post("/admin/users", new { userName = (a + n).ToLowerInvariant() is var u && n == 2 ? "x" + u : u, fullName, roleId = shop.Roles["Supervisor"], storeId = shop.Lahore, active = true })).Ok();
        Assert.Equal([a + " Tariq"], await On("/admin/users?q=", a, "fullName"));
    }

    // ---------- invoices ----------

    [Fact]
    public async Task An_invoice_is_paid_charged_refunded_and_voided()
    {
        var owner = await shop.OwnerNow();
        var till = await shop.OpenTill();
        var v = await shop.Product();
        var c = await Client();
        var account = await Account();
        var today = DateOnly.FromDateTime(shop.Clock.Now).ToString("yyyy-MM-dd");
        var (one, two) = (till.Sale([(v, 1000, 11800, 1800)], "account", c), till.Sale([(v, 2000, 11800, 1800)], "account", c));
        await till.Sync("sale", one);
        shop.Clock.Forward(TimeSpan.FromMinutes(1));
        await till.Sync("sale", two);
        var (a, b) = ((Guid)one["id"]!, (Guid)two["id"]!);
        Assert.Equal((35_400, 35_400), (await Balance(c), await Owed(c)));
        Assert.Equal(2, (int)(await Owner($"/invoices?q={(string)(await Owner($"/customers/{c}"))["accountNo"]!}&by=account&show=open"))["total"]!);
        foreach (var sort in new[] { "first", "last", "company", "account", "date", "total", "balance", "no", "discount", "lastPaid", "lastAmount", "penalty" }) await Owner($"/invoices?sort={sort}");
        Assert.Equal(1800, (long)(await Owner($"/invoices?q={one["receiptNo"]}"))["rows"]![0]!["tax1"]!);

        object Payment(long amount, bool distribute) => new { storeId = shop.Lahore, accountId = account, amount, method = "cheque", date = today, distribute };
        (await owner.Post($"/invoices/{b}/pay", Payment(30_000, false))).Is(400, "invoice.overpaid");
        (await owner.Post($"/invoices/{b}/pay", Payment(10_000, false))).Ok();
        var second = await Owner($"/invoices/{b}");
        Assert.Equal((13_600, 10_000, "cheque"), ((long)second["balance"]!, (long)second["lastPaidAmount"]!, (string)second["payments"]![0]!["method"]!));
        // Spread over all: the oldest is paid first.
        (await owner.Post($"/invoices/{b}/pay", Payment(12_800, true))).Ok();
        Assert.Equal((0, 12_600), ((long)(await Owner($"/invoices/{a}"))["balance"]!, (long)(await Owner($"/invoices/{b}"))["balance"]!));
        Assert.Equal((12_600, 12_600), (await Balance(c), await Owed(c)));

        // A late charge is paid before the rest.
        (await owner.Post($"/invoices/{b}/charge", new { amount = 600 })).Ok();
        Assert.Equal((13_200, 13_200), (await Balance(c), await Owed(c)));
        (await owner.Post($"/invoices/{b}/pay", Payment(1_000, false))).Ok();
        second = await Owner($"/invoices/{b}");
        Assert.Equal((0, 12_200), ((long)second["penalty"]!, (long)second["due"]!));

        // Voided only once nothing is paid on it.
        (await owner.Post($"/invoices/{b}/void", new { reason = "Wrong client" })).Is(400, "void.refund");
        (await owner.Post($"/invoices/{b}/refund", new { storeId = shop.Lahore, accountId = account, amount = 99_000, date = today, reason = "Wrong client" })).Is(400, "invoice.refund");
        (await owner.Post($"/invoices/{b}/refund", new { storeId = shop.Lahore, accountId = account, amount = 12_000, date = today, reason = "Wrong client" })).Ok();
        Assert.Equal((24_200, 24_200), (await Balance(c), await Owed(c)));
        var stock = await shop.OnHand(v);
        (await owner.Post($"/invoices/{b}/void", new { reason = "Wrong client" })).Ok();
        Assert.Equal((0, 0, stock + 2000), (await Balance(c), await Owed(c), await shop.OnHand(v)));
        (await owner.Post($"/invoices/{b}/pay", Payment(100, false))).Is(400, "sale.voided");

        var from = DateOnly.FromDateTime(shop.Clock.Now).AddDays(-5).ToString("yyyy-MM-dd");
        var until = DateOnly.FromDateTime(shop.Clock.Now).AddDays(1).ToString("yyyy-MM-dd");
        var page = (await Owner($"/invoices/statements?from={from}&to={until}&customerId={c}"))["customers"]![0]!;
        Assert.Equal((0, 0), ((long)page["opening"]!, (long)page["closing"]!));
        Assert.True(page["entries"]!.AsArray().Count >= 7);
    }

    [Fact]
    public async Task Deleted_invoices_leave_the_list_and_give_back_goods_and_debt()
    {
        var owner = await shop.OwnerNow();
        var till = await shop.OpenTill();
        var v = await shop.Product();
        var c = await Client();
        var account = await Account();
        var sales = Enumerable.Range(0, 3).Select(_ => till.Sale([(v, 1000, 11800, 1800)], "account", c)).ToList();
        foreach (var s in sales) await till.Sync("sale", s);
        var ids = sales.Select(s => (Guid)s["id"]!).ToArray();
        var number = (string)(await Owner($"/customers/{c}"))["accountNo"]!;
        async Task<int> Listed(string show) => (int)(await Owner($"/invoices?q={number}&by=account&show={show}"))["total"]!;
        var stock = await shop.OnHand(v);
        (await owner.Post("/flags", new { kind = "invoices", on = true, ids })).Ok();
        Assert.Equal((3, 3, 0), (await Listed(""), await Listed("flagged"), await Listed("off")));

        // One that was paid on stops all of them, and the answer names it.
        (await owner.Post($"/invoices/{ids[1]}/pay", new { storeId = shop.Lahore, accountId = account, amount = 1_000, method = "cash", date = DateOnly.FromDateTime(shop.Clock.Now).ToString("yyyy-MM-dd"), distribute = false })).Ok();
        (await owner.Post("/invoices/delete", new { ids, reason = "Test" })).Is(400, "void.refund");
        Assert.Equal((3, stock, 34_400), (await Listed(""), await shop.OnHand(v), await Owed(c)));
        (await owner.Post("/invoices/delete", new { ids = new[] { ids[0] }, reason = " " })).Is(400, "void.reason");
        (await owner.Post("/invoices/delete", new { ids = Array.Empty<Guid>(), reason = "Test" })).Is(400, "invoice.ids");

        (await owner.Post("/invoices/delete", new { ids = new[] { ids[0], ids[2] }, reason = "Made twice" })).Ok();
        Assert.Equal((1, 1, 2), (await Listed(""), await Listed("flagged"), await Listed("off")));
        Assert.Equal((stock + 2000, 10_800, 10_800), (await shop.OnHand(v), await Balance(c), await Owed(c)));
        Assert.Equal("Made twice", (string)(await Owner($"/invoices/{ids[0]}"))["voidReason"]!);
        (await owner.Post("/invoices/delete", new { ids = new[] { ids[0] }, reason = "Again" })).Is(400, "sale.voided");
    }

    [Fact]
    public async Task A_return_takes_its_part_off_the_invoice()
    {
        var till = await shop.OpenTill(role: "Supervisor");
        var v = await shop.Product();
        var c = await Client();
        var sale = till.Sale([(v, 2000, 11800, 1800)], "account", c);
        await till.Sync("sale", sale);
        (await till.Http.Post("/till/returns", new { id = Guid.NewGuid(), shiftId = till.ShiftId, saleId = sale["id"], receiptNo = till.NextReceipt(), method = "cash", reason = "Too small", lines = new[] { new { lineId = sale["lines"]![0]!["id"], qty = 1000, restock = true } } })).Ok();
        Assert.Equal((11_800, 11_800), (await Balance(c), await Owed(c)));
    }

    [Fact]
    public async Task Only_those_who_look_after_money_or_clients_see_invoices()
    {
        var (stock, _, _, _) = await shop.Office("Stock keeper", shop.Lahore);
        (await stock.Get("/invoices")).Is(403, "auth.denied");
        (await stock.Get("/clients")).Is(403, "auth.denied");
        (await stock.Post("/flags", new { kind = "clients", on = true })).Is(403, "auth.denied");
        (await stock.Post("/flags", new { kind = "items", on = false })).Ok();
    }

    // ---------- flags, suppliers and orders ----------

    [Fact]
    public async Task Flags_choose_rows()
    {
        var owner = await shop.OwnerNow();
        var name = "Flagme" + Guid.NewGuid().ToString("N")[..6];
        for (var i = 0; i < 3; i++) await Item(p => p["name"] = $"{name} {i}");
        Assert.Equal(3, (int)(await owner.Post("/flags", new { kind = "items", on = true, q = name })).Ok()["changed"]!);
        Assert.Equal(3, (int)(await Owner($"/inventory?q={name}&show=flagged"))["total"]!);
        var one = (Guid)(await Owner($"/inventory?q={name}"))["rows"]![0]!["id"]!;
        await owner.Post("/flags", new { kind = "items", on = false, ids = new[] { one } });
        Assert.Equal(2, (int)(await Owner($"/inventory?q={name}&show=flagged"))["total"]!);
    }

    [Fact]
    public async Task An_order_can_be_worked_out_and_its_shipping_goes_into_the_cost()
    {
        var owner = await shop.OwnerNow();
        var company = "Seller " + Guid.NewGuid().ToString("N")[..6];
        var supplier = (Guid)(await owner.Post("/suppliers", new { company, country = "Pakistan", fax = "0421" })).Ok()["id"]!;
        Assert.Equal("Pakistan", (string)(await Owner($"/suppliers/browse?q={company}&sort=company"))["rows"]![0]!["country"]!);
        var (_, v, _) = await Item(p => p["supplierId"] = supplier, x => { x["baseStock"] = 30_000L; x["reorderPoint"] = 15_000L; x["inStock"] = 0L; });
        var till = await shop.OpenTill();
        await till.Sync("sale", till.Sale([(v, 6000, 11800, 1800)])); // it goes to minus 6
        long Suggested(JsonNode rows) => rows.AsArray().Where(r => (Guid)r!["id"]! == v).Select(r => (long)r!["suggest"]!).FirstOrDefault(-1);
        Assert.Equal(36_000, Suggested(await Owner($"/orders/suggested?storeId={shop.Lahore}&supplierId={supplier}"))); // up to the base stock
        Assert.Equal(8_000, Suggested(await Owner($"/orders/suggested?storeId={shop.Lahore}&supplierId={supplier}&method=week"))); // 6 in three weeks is 2 a week, and 6 are short
        Assert.Equal(10_000, Suggested(await Owner($"/orders/suggested?storeId={shop.Lahore}&supplierId={supplier}&method=weeks")));
        Assert.Equal(0, Suggested(await Owner($"/orders/suggested?storeId={shop.Lahore}&supplierId={supplier}&method=blank")));
        (await owner.Get($"/orders/suggested?storeId={shop.Lahore}&method=blank")).Is(400, "order.method");

        var order = (Guid)(await owner.Post("/orders", new { storeId = shop.Lahore, supplierId = supplier, lines = new[] { new { variantId = v, qty = 16_000, unitCost = 5_000 } } })).Ok()["id"]!;
        (await owner.Post($"/orders/{order}/order")).Ok();
        var line = (await Owner($"/orders/{order}"))["lines"]![0]!;
        Assert.Equal((6_000, 30_000, -6_000), ((long)line["sold3Weeks"]!, (long)line["baseStock"]!, (long)line["onHand"]!));
        (await owner.Post($"/orders/{order}/receive", new { lines = new[] { new { lineId = line["id"], qty = 16_000 } }, invoice = "S-1", extra = 1_600, flag = true })).Ok();
        Assert.Equal(5_100, await shop.Query<long>("SELECT AvgCost FROM StockLevels WHERE VariantId = @v AND StoreId = @s", ("@v", v), ("@s", shop.Lahore)));
        Assert.Equal(80_000, (long)(await Owner($"/suppliers/browse?q={company}"))["rows"]![0]!["owed"]!); // shipping is not owed to the supplier
        Assert.Equal(1, await shop.Query<long>("SELECT Flagged FROM Variants WHERE Id = @v", ("@v", v)));
    }

    [Fact]
    public async Task The_average_cost_of_all_stores_counts_what_each_has()
    {
        var owner = await shop.OwnerNow();
        var (_, v, full) = await Item(null, x => x["inStock"] = 0L);
        (await owner.Post("/stock/adjust", new { storeId = shop.Lahore, variantId = v, qty = 10_000, reason = "Opening" })).Ok();
        (await owner.Post("/stock/adjust", new { storeId = shop.Islamabad, variantId = v, qty = 30_000, reason = "Opening" })).Ok();
        await shop.Query<long?>("UPDATE StockLevels SET AvgCost = 9000 WHERE VariantId = @v AND StoreId = @s", ("@v", v), ("@s", shop.Lahore));
        var sku = (string)full["variants"]![0]!["sku"]!;
        long Average(JsonNode list) => (long)list["rows"]![0]!["avgCost"]!;
        Assert.Equal(6_000, Average(await Owner($"/inventory?q={sku}&by=code"))); // 10 at 90 and 30 at 50
        Assert.Equal(9_000, Average(await Owner($"/inventory?q={sku}&by=code&storeId={shop.Lahore}")));
        (await owner.Post("/stock/adjust", new { storeId = shop.Islamabad, variantId = v, qty = -30_000, reason = "Gone" })).Ok();
        (await owner.Post("/stock/adjust", new { storeId = shop.Lahore, variantId = v, qty = -10_000, reason = "Gone" })).Ok();
        Assert.True(Average(await Owner($"/inventory?q={sku}&by=code")) > 0); // nothing left, and no division by zero
    }

    [Fact]
    public async Task Goods_a_customer_ordered_are_logged_and_filled()
    {
        var till = await shop.OpenTill();
        var v = await shop.Product();
        var c = await Client();
        (await till.Http.Post("/till/orders", new { variantId = v, qty = 2000, unitPrice = 11800, customerId = c, paid = false, note = "Blue ones" })).Ok();
        var order = (await till.Http.Get("/till/orders")).Ok().Body!.AsArray().First(o => (Guid)o!["variantId"]! == v)!;
        var sale = till.Sale([(v, 2000, 11800, 1800)], customer: c);
        sale["orders"] = new JsonArray(order["id"]!.DeepClone());
        Assert.Equal("", Flags(await till.Sync("sale", sale)));
        Assert.Equal("filled", await shop.Query<string>("SELECT Status FROM CustomerOrders WHERE Id = @o", ("@o", (Guid)order["id"]!)));
    }

    [Fact]
    public async Task The_settings_for_invoices_are_checked()
    {
        var owner = await shop.OwnerNow();
        (await owner.Put("/admin/settings", new Dictionary<string, string> { ["invoice.penalty"] = "1.5", ["invoice.grace"] = "10", ["invoice.header"] = "Test Mart\nMall Road" })).Ok();
        (await owner.Put("/admin/settings", new Dictionary<string, string> { ["invoice.penalty"] = "a lot" })).Is(400, "setting.value");
        (await owner.Put("/admin/settings", new Dictionary<string, string> { ["invoice.footer"] = "1\n2\n3" })).Is(400, "setting.value");
        var till = await shop.OpenTill();
        var v = await shop.Product();
        var c = await Client();
        var sale = till.Sale([(v, 1000, 100_000, 1800)], "account", c, offline: true);
        sale["soldAt"] = shop.Clock.Now.AddDays(-25);
        await till.Sync("sale", sale);
        var got = await Owner($"/invoices/{sale["id"]}");
        Assert.Equal(("Test Mart\nMall Road", 1, 1500), ((string)got["header"]!, (int)got["lateMonths"]!, (long)got["lateCharge"]!));
    }
}
