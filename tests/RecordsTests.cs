using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Services;

namespace SmaRetail.Tests;

[Collection("shop")]
public class RecordsTests(Shop shop)
{
    [Fact]
    public async Task The_books_cannot_be_rewritten_even_with_the_database_open()
    {
        var t = await shop.OpenTill(role: "Supervisor");
        var owner = await shop.OwnerNow();
        await t.Sync("cash", new { id = Guid.NewGuid(), shiftId = t.ShiftId, userId = t.Cashier, at = shop.Clock.Now, amount = -1000, reason = "Tea" });
        var v = await shop.Product();
        var s = t.Sale([(v, 1000, 11800, 1800)]);
        await t.Sync("sale", s);
        (await t.Http.Post($"/till/sales/{(Guid)s["id"]!}/void", new { reason = "Mistake" })).Ok();
        await t.Sync("sale", t.Sale([(v, 1000, 11800, 1800)]));
        await t.Sync("shift.close", new { id = t.ShiftId, userId = t.Cashier, at = shop.Clock.Now, countedCash = 1, note = "" });
        var account = (Guid)(await owner.Get("/money/accounts")).Ok().Body![0]!["id"]!;
        (await owner.Post("/money/expenses", new { storeId = shop.Lahore, accountId = account, category = "Rent", amount = 1000, date = DateOnly.FromDateTime(shop.Clock.Now) })).Ok();
        foreach (var sql in (string[])["UPDATE Audit SET Detail = 'x'", "DELETE FROM Audit", "UPDATE StockMoves SET Qty = 1", "DELETE FROM StockMoves", "DELETE FROM MoneyEntries", "UPDATE MoneyEntries SET Amount = 1", "DELETE FROM PriceChanges", "DELETE FROM CashMoves", "DELETE FROM SaleLines", "UPDATE SaleLines SET Qty = 1", "DELETE FROM Payments", "UPDATE Payments SET Amount = 1",
            "DELETE FROM Sales", "UPDATE Sales SET Total = 1", "UPDATE Sales SET Flags = ''", "UPDATE Sales SET Voided = 0 WHERE Voided = 1", "DELETE FROM Shifts", "UPDATE Shifts SET CountedCash = 0 WHERE ClosedAt IS NOT NULL"])
        {
            var e = await Record.ExceptionAsync(() => shop.Query<long>(sql));
            Assert.True(e is SqlException { Number: 51001 }, $"The database allowed: {sql} {e?.Message}");
        }
    }

    [Fact]
    public async Task A_changed_audit_log_is_noticed()
    {
        Assert.Null((await (await shop.OwnerNow()).Get("/admin/audit/verify")).Ok().Body!["brokenAt"]);
        // Someone who takes the guards off a copy still leaves a trace.
        var copy = shop.Database.Name + "_copy";
        var backup = (string)(await (await shop.OwnerNow()).Post("/admin/backups")).Ok()["name"]!;
        Assert.True(await BackupService.Restore(Path.Combine(shop.Place.Backups, backup), new(TestDatabase.In(copy), shop.Place.Backups)));
        await Assert.ThrowsAsync<SqlException>(() => TestDatabase.Run(copy, "UPDATE Audit SET Detail = 'nothing to see' WHERE Id = 3"));
        await TestDatabase.Run(copy, "DISABLE TRIGGER ALL ON Audit");
        await TestDatabase.Run(copy, "UPDATE Audit SET Detail = 'nothing to see' WHERE Id = 3");
        var options = new DbContextOptionsBuilder<Db>();
        Db.Use(options, TestDatabase.In(copy));
        await using var db = new Db(options.Options, new());
        Assert.Equal(3, (await Audit.Verify(db)).BrokenAt);
    }

    [Fact]
    public async Task A_backup_is_checked_and_can_be_restored()
    {
        var v = await shop.Product(stock: 7000);
        var owner = await shop.OwnerNow();
        var name = (string)(await owner.Post("/admin/backups")).Ok()["name"]!;
        var file = Path.Combine(shop.Place.Backups, name);
        Assert.Contains((await owner.Get("/admin/backups")).Ok().Body!.AsArray(), b => (string)b!["name"]! == name && (bool)b["good"]!);
        var target = shop.Database.Name + "_restored";
        var place = new DatabasePlace(TestDatabase.In(target), shop.Place.Backups);
        async Task<long> OnHand(string database) => Convert.ToInt64(await TestDatabase.Run(database, "SELECT OnHand FROM StockLevels WHERE VariantId = @v", ("@v", v)));
        await TestDatabase.Run("master", $"CREATE DATABASE [{target}]");
        await TestDatabase.Run(target, "CREATE TABLE TheOldOne (Id int)");
        Assert.True(await BackupService.Restore(file, place));
        Assert.Equal(7000, await OnHand(target));
        // The one it replaced is never thrown away.
        var aside = (string)(await TestDatabase.Run("master", "SELECT name FROM sys.databases WHERE LEFT(name, LEN(@t) + 7) = @t + ' before'", ("@t", target)))!;
        Assert.Equal(1, await TestDatabase.Run(aside, "SELECT count(*) FROM sys.tables WHERE name = 'TheOldOne'"));

        // A damaged backup is refused and the database is left alone. So is one that is in use.
        await TestDatabase.Run(target, "UPDATE StockLevels SET OnHand = 1 WHERE VariantId = @v", ("@v", v));
        var bad = Path.Combine(shop.Dir, "bad.bak");
        var bytes = await File.ReadAllBytesAsync(file);
        Random.Shared.NextBytes(bytes.AsSpan(bytes.Length / 2, 4096 * 6));
        await File.WriteAllBytesAsync(bad, bytes);
        Assert.False(await BackupService.Restore(bad, place));
        Assert.False(await BackupService.Restore(Path.Combine(shop.Dir, "nothing.bak"), place));
        await using (var open = new SqlConnection(TestDatabase.In(target)))
        {
            await open.OpenAsync();
            Assert.False(await BackupService.Restore(file, place));
        }
        Assert.Equal(1, await OnHand(target));
        Assert.DoesNotContain(Directory.GetFiles(shop.Place.Backups), f => f.Contains("restoring")); // nothing left lying about
    }

    [Fact]
    public async Task Buying_updates_stock_cost_and_what_is_owed()
    {
        var v = await shop.Product(stock: 10_000, cost: 5000, expiry: true);
        var owner = await shop.OwnerNow();
        var supplier = (Guid)(await owner.Post("/suppliers", new { name = "Supplier " + Guid.NewGuid().ToString("N")[..6], active = true })).Ok()["id"]!;
        var order = (Guid)(await owner.Post("/orders", new { storeId = shop.Lahore, supplierId = supplier, lines = new[] { new { variantId = v, qty = 10_000, unitCost = 7000 } } })).Ok()["id"]!;
        (await owner.Post($"/orders/{order}/order")).Ok();
        var line = (Guid)(await owner.Get($"/orders/{order}")).Ok()["lines"][0]!["id"]!;
        var invoice = "INV-" + Random.Shared.Next(100_000, 999_999);
        Task<Answer> Receive(long qty, string? expires, string no) => owner.Post($"/orders/{order}/receive", new { invoice = no, lines = new[] { new { lineId = line, qty, batchNo = "B1", expires } } });
        (await Receive(4000, null, invoice)).Is(400, "receive.expiry");
        (await Receive(4000, "2027-03-01", invoice)).Ok();
        (await Receive(4000, "2027-03-01", invoice)).Is(409, "invoice.duplicate");
        (await Receive(7000, "2027-03-01", invoice + "B")).Is(400, "receive.toomany");
        (await Receive(6000, "2027-04-01", invoice + "B")).Ok();
        Assert.Equal(20_000, await shop.OnHand(v));
        Assert.Equal(6000, await shop.Query<long>("SELECT AvgCost FROM StockLevels WHERE VariantId = @v AND StoreId = @s", ("@v", v), ("@s", shop.Lahore))); // 10 at 50 and 10 at 70
        Assert.Equal(70_000, await shop.Query<long>("SELECT sum(Amount) FROM SupplierEntries WHERE SupplierId = @s", ("@s", supplier)));

        // Expiry dates go along to the other store.
        var sent = (Guid)(await owner.Post("/stock/transfers", new { fromStoreId = shop.Lahore, toStoreId = shop.Islamabad, lines = new[] { new { variantId = v, qty = 5000 } } })).Ok()["id"]!;
        (await owner.Post($"/stock/transfers/{sent}/receive")).Ok();
        Assert.Equal("4000 2027-03-01,1000 2027-04-01", await shop.Query<string>("SELECT STRING_AGG(CONCAT(Remaining, ' ', CONVERT(char(10), Expires, 23)), ',') WITHIN GROUP (ORDER BY Expires) FROM Batches WHERE VariantId = @v AND StoreId = @s", ("@v", v), ("@s", shop.Islamabad)));
    }

    [Fact]
    public async Task A_new_item_can_come_with_its_stock_and_shows_in_the_inventory()
    {
        var owner = await shop.OwnerNow();
        var name = "Teapot " + Guid.NewGuid().ToString("N")[..8];
        object Item(string called, long? inStock, Guid? at, bool expiry = false) => new
        {
            name = called, categoryId = shop.Category, taxRateId = shop.Gst, kind = "standard", unit = "pc", soldByWeight = false, trackExpiry = expiry, trackRfid = false, active = true, stockStoreId = at,
            variants = new[] { new { label = "Blue", sku = "", price = 90000L, cost = 60000L, reorderPoint = 5000L, reorderQty = 0L, active = true, inStock }, new { label = "Red", sku = "", price = 90000L, cost = 60000L, reorderPoint = 5000L, reorderQty = 0L, active = true, inStock = (long?)null } },
        };
        async Task<long> Products(string called) => await shop.Query<long>("SELECT count(*) FROM Products WHERE Name = @n", ("@n", called));
        async Task<int> Lines(string show, string extra = "") => (int)(await owner.Get($"/stock?storeId={shop.Lahore}&q={Uri.EscapeDataString(name)}&show={show}{extra}")).Ok()["total"]!;

        var before = (await owner.Get($"/stock/summary?storeId={shop.Lahore}")).Ok();
        (await owner.Post("/products", Item(name, 12_000, shop.Lahore))).Ok();
        var rows = (await owner.Get($"/stock?storeId={shop.Lahore}&q={Uri.EscapeDataString(name)}")).Ok()["rows"].AsArray();
        Assert.Equal(["12000", "0"], rows.OrderBy(r => (string)r!["label"]!).Select(r => r!["onHand"]!.ToString()));
        Assert.Equal(("Things", 90000L), ((string)rows[0]!["category"]!, (long)rows[0]!["price"]!));
        Assert.Equal((2, 1, 1, 0), (await Lines(""), await Lines("in"), await Lines("out"), await Lines("low"))); // the red one was never kept here, so it is not running low
        Assert.Equal((2, 0), (await Lines("", $"&categoryId={shop.Category}"), await Lines("", $"&categoryId={Guid.NewGuid()}")));
        Assert.Equal(1L, await shop.Query<long>("SELECT count(*) FROM StockMoves m JOIN Variants v ON v.Id = m.VariantId JOIN Products p ON p.Id = v.ProductId WHERE p.Name = @n AND m.Kind = 'opening' AND m.Qty = 12000 AND m.UnitCost = 60000", ("@n", name)));
        var after = (await owner.Get($"/stock/summary?storeId={shop.Lahore}")).Ok();
        long Up(string key) => (long)after[key]! - (long)before[key]!;
        Assert.Equal((2L, 1L, 1L, 0L, 720_000L), (Up("items"), Up("in"), Up("out"), Up("low"), Up("value")));
        // The Inventory window goes by the same rule, for one store and for all of them.
        async Task<(int, int)> Window() => ((int)(await owner.Get($"/inventory?q={Uri.EscapeDataString(name)}&show=low&storeId={shop.Lahore}")).Ok()["total"]!, (int)(await owner.Get($"/inventory?q={Uri.EscapeDataString(name)}&show=low")).Ok()["total"]!);
        Assert.Equal((0, 0), await Window());
        async Task<(string, string)> Level(string size, Guid? at) => (await owner.Get($"/inventory?q={Uri.EscapeDataString(name)}{(at is null ? "" : "&storeId=" + at)}")).Ok() is var a && (Guid)a["rows"]!.AsArray().Single(r => (string)r!["label"]! == size)!["id"]! is var id
            && a["marks"]!.AsArray().SingleOrDefault(m => (Guid)m!["id"]! == id) is { } m ? ((string)m["mark"]!, (string)m["where"]!) : ("", "");
        Assert.Equal((("", ""), ("out", "")), (await Level("Blue", shop.Lahore), await Level("Red", shop.Lahore)));
        // Once the blue one is down to its own reorder level it is low, in the list, the figure and on the home page alike. Sold out, it still is.
        var blue = (Guid)rows.Single(r => (string)r!["label"]! == "Blue")!["id"]!;
        foreach (var taken in new[] { -7_000, -5_000 })
        {
            (await owner.Post("/stock/adjust", new { storeId = shop.Lahore, variantId = blue, qty = taken, reason = "Test" })).Ok();
            after = (await owner.Get($"/stock/summary?storeId={shop.Lahore}")).Ok();
            Assert.Equal((1, 1L), (await Lines("low"), Up("low")));
            Assert.Equal((1, 1), await Window());
            Assert.Equal((taken == -7_000 ? "low" : "out", ""), await Level("Blue", shop.Lahore));
            Assert.Equal((long)after["low"]!, (long)(await owner.Get($"/dashboard?storeId={shop.Lahore}")).Ok()["lowStock"]!);
        }

        // With enough in one store and none in the other, the line for all stores says which one it is about. More than 500 is too much.
        (await owner.Post("/stock/adjust", new { storeId = shop.Islamabad, variantId = blue, qty = 20_000, reason = "Test" })).Ok();
        var code = await shop.Query<string>("SELECT Code FROM Stores WHERE Id = @s", ("@s", shop.Lahore));
        Assert.Equal((("out", code), ("", "")), (await Level("Blue", null), await Level("Blue", shop.Islamabad)));
        (await owner.Post("/stock/adjust", new { storeId = shop.Islamabad, variantId = blue, qty = 481_000, reason = "Test" })).Ok();
        Assert.Equal(("high", ""), await Level("Blue", shop.Islamabad));
        Assert.Equal(1, (int)(await owner.Get($"/inventory?q={Uri.EscapeDataString(name)}&show=high&storeId={shop.Islamabad}")).Ok()["total"]!);

        // The buttons above the list count what the list then shows.
        var counts = (await owner.Get("/inventory/levels")).Ok();
        foreach (var show in new[] { "low", "out", "high" }) Assert.Equal((int)(await owner.Get("/inventory?take=1&show=" + show)).Ok()["total"]!, (int)counts[show]!);

        // Refused stock takes the item with it, so nothing is left half done.
        (await owner.Post("/products", Item(name + " a", 5000, null))).Is(400, "store.needed");
        (await owner.Post("/products", Item(name + " a", -5000, shop.Lahore))).Is(400, "field.quantity");
        (await owner.Post("/products", Item(name + " a", 5000, shop.Lahore, expiry: true))).Is(400, "receive.expiry");
        (await owner.Post("/products", Item(name + " a", 5000, Guid.NewGuid()))).Is(404, "not.found");
        (await (await shop.Office("Manager", shop.Lahore)).Http.Post("/products", Item(name + " a", 5000, shop.Islamabad))).Is(403, "store.denied");
        var key = "Pricing " + Guid.NewGuid().ToString("N")[..5];
        shop.Roles[key] = (Guid)(await owner.Post("/admin/roles", new { name = key, permissions = new[] { "products" }, requireTwoFactor = false })).Ok()["id"]!;
        var pricing = (await shop.Office(key)).Http;
        (await pricing.Post("/products", Item(name + " a", 5000, shop.Lahore))).Is(403, "auth.denied");
        Assert.Equal(0L, await Products(name + " a"));
        (await pricing.Post("/products", Item(name + " a", null, null))).Ok();
        var keeper = (await shop.Office("Stock keeper", shop.Lahore)).Http;
        (await keeper.Post("/products", Item(name + " b", null, null))).Is(403, "auth.denied");
        Assert.Null((await keeper.Get("/stock/summary")).Ok()["value"]); // what things cost stays private
        (await keeper.Get($"/stock/summary?storeId={shop.Islamabad}")).Is(403, "store.denied");
    }

    [Fact]
    public async Task What_begins_with_the_typed_letters_comes_alone()
    {
        var owner = await shop.OwnerNow();
        // Letters that no other item has, so the lists hold only these.
        var a = "Qx" + Guid.NewGuid().ToString("N")[..5];
        var barcode = "0" + Random.Shared.NextInt64(10_000_000_000, 99_999_999_999);
        async Task Item(string name, string label = "", string? code = null) => (await owner.Post("/products", new { name, categoryId = shop.Category, taxRateId = shop.Gst, kind = "standard", unit = "pc", soldByWeight = false, trackExpiry = false, trackRfid = true, active = true,
            variants = new[] { new { label, sku = "", barcode = code, price = 11800, cost = 5000, reorderPoint = 0, reorderQty = 0, active = true } } })).Ok();
        await Item(a + " chicken"); await Item(a + " paratha"); await Item("Dawn " + a + " samosa"); await Item("Zz" + a + "zz sauce", "Big", barcode);
        async Task<string[]> On(string path, string q) => [.. ((await owner.Get(path + Uri.EscapeDataString(q))).Ok().Body is var r && r is System.Text.Json.Nodes.JsonArray list ? list : r!["rows"]!.AsArray()).Select(x => (string)x!["name"]!).Order()];
        foreach (var path in new[] { "/inventory?q=", "/inventory?by=name&q=", "/variants?q=", $"/stock?storeId={shop.Lahore}&q=" })
        {
            Assert.Equal([a + " chicken", a + " paratha"], await On(path, a.ToLowerInvariant()));
            Assert.Equal([a + " chicken"], await On(path, a + " chi"));
            Assert.Equal(["Dawn " + a + " samosa"], await On(path, a + " sam")); // no name begins with it, so the words count
            Assert.Equal(["Zz" + a + "zz sauce"], await On(path, a + "zz")); // and at last a piece from the middle
            Assert.Empty(await On(path, a + "nothing"));
        }
        // Selecting everything found selects what the list shows, and no more.
        Assert.Equal(2, (int)(await owner.Post("/flags", new { kind = "items", on = true, q = a })).Ok()["changed"]!);
        Assert.Equal([a + " chicken", a + " paratha"], await On("/inventory?ticked=true&q=", a));
        (await owner.Post("/flags", new { kind = "items", on = false, q = a })).Ok();
        // A scanner may leave out the 0 in front of a barcode, or add one.
        foreach (var code in new[] { barcode, "0" + barcode }) Assert.Equal("Zz" + a + "zz sauce", (string?)(await owner.Get("/inventory/check?code=" + code)).Ok()["item"]!["name"]);
    }

    [Fact]
    public async Task Search_finds_an_item_by_its_name_as_shown()
    {
        var owner = await shop.OwnerNow();
        var mark = "Zq" + Guid.NewGuid().ToString("N")[..6];
        object Size(string label) => new { label, sku = "", price = 11800, cost = 5000, reorderPoint = 0, reorderQty = 0, active = true };
        (await owner.Post("/products", new { name = mark + " soap", categoryId = shop.Category, taxRateId = shop.Gst, kind = "standard", unit = "pc", soldByWeight = false, trackExpiry = false, trackRfid = true, active = true, variants = new[] { Size("Rose"), Size("Lemon") } })).Ok();
        async Task<int> Found(string path, string q) => (await owner.Get(path + Uri.EscapeDataString(q))).Ok().Body is var r && r is System.Text.Json.Nodes.JsonArray a ? a.Count : (int)r!["total"]!;
        Assert.Equal(1, await Found("/variants?q=", mark + " soap, Rose"));
        Assert.Equal(1, await Found("/variants?q=", "rose " + mark.ToLowerInvariant()));
        Assert.Equal(2, await Found("/variants?q=", mark));
        Assert.Equal(0, await Found("/variants?q=", mark + " Rose Lemon"));
        Assert.Equal(1, await Found("/products?q=", mark + " soap, Lemon"));
        Assert.Equal(1, await Found($"/stock?storeId={shop.Lahore}&q=", mark + " soap, Rose"));
        var rose = (Guid)(await owner.Get("/variants?q=" + Uri.EscapeDataString(mark + ", rose"))).Ok().Body![0]!["id"]!;
        var epc = "E280" + Guid.NewGuid().ToString("N")[..20].ToUpperInvariant();
        (await owner.Post("/rfid/link", new { variantId = rose, storeId = shop.Lahore, epcs = new[] { epc }, addStock = true })).Ok();
        Assert.Equal(1, await Found("/rfid/tags?q=", mark + " soap, Rose"));
        Assert.Equal(1, await Found("/rfid/tags?q=", epc[4..].ToLowerInvariant()));
    }

    [Fact]
    public async Task Every_stock_figure_equals_the_sum_of_its_movements()
    {
        var t = await shop.OpenTill();
        await t.Sync("sale", t.Sale([(await shop.Product(), 1000, 11800, 1800)]));
        Assert.Equal(0, await shop.Query<long>("SELECT count(*) FROM StockLevels l WHERE l.OnHand <> (SELECT coalesce(sum(m.Qty), 0) FROM StockMoves m WHERE m.StoreId = l.StoreId AND m.VariantId = l.VariantId)"));
        Assert.Equal(0, await shop.Query<long>("SELECT count(*) FROM Customers c WHERE c.Balance <> (SELECT coalesce(sum(e.Amount), 0) FROM CustomerEntries e WHERE e.CustomerId = c.Id)"));
    }
}
