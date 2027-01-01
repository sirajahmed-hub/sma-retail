using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.DependencyInjection;
using SmaRetail.Domain;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Tests;

/// <summary>A clock the tests can move forward.</summary>
public sealed class TestClock : TimeProvider
{
    private TimeSpan _ahead;
    public override DateTimeOffset GetUtcNow() => DateTimeOffset.UtcNow + _ahead;
    public void Forward(TimeSpan by) => _ahead += by;
    public DateTime Now => GetUtcNow().UtcDateTime;
}

public record Answer(HttpStatusCode Status, JsonNode? Body, HttpResponseMessage Raw)
{
    public string Code => Body is JsonObject o ? (string?)o["code"] ?? "" : "";
    public JsonNode this[string name] => Body![name]!;
    public Answer Ok() => (int)Status < 300 ? this : throw new InvalidOperationException($"{(int)Status} {Body}");
    public void Is(int status, string code) { Assert.Equal((status, code), ((int)Status, Code)); }
}

/// <summary>One browser: its own cookies, and the header the real pages send.</summary>
public sealed class Browser(HttpClient http)
{
    public HttpClient Http { get; } = http;
    public async Task<Answer> Send(HttpMethod method, string path, object? body = null, (string, string)[]? headers = null, bool marked = true)
    {
        using var m = new HttpRequestMessage(method, "/api" + path);
        if (body is not null) m.Content = JsonContent.Create(body);
        if (marked) m.Headers.Add("X-SMA-Request", "1");
        foreach (var (k, v) in headers ?? []) m.Headers.TryAddWithoutValidation(k, v);
        var r = await Http.SendAsync(m);
        var text = await r.Content.ReadAsStringAsync();
        JsonNode? json = null;
        try { json = text == "" ? null : JsonNode.Parse(text); } catch (JsonException) { }
        return new(r.StatusCode, json, r);
    }
    public Task<Answer> Get(string path) => Send(HttpMethod.Get, path);
    public Task<Answer> Post(string path, object? body = null) => Send(HttpMethod.Post, path, body ?? new { });
    public Task<Answer> Put(string path, object body) => Send(HttpMethod.Put, path, body);
    public Task<Answer> Delete(string path) => Send(HttpMethod.Delete, path);
}

/// <summary>A working till: enrolled, signed in, with a shift open.</summary>
public sealed class TestTill(Shop shop, Browser b, Guid id, Guid storeId, string code, int number, Guid cashier)
{
    public Browser Http { get; } = b;
    public Guid Id => id;
    public Guid StoreId => storeId;
    public Guid Cashier { get; set; } = cashier;
    public Guid ShiftId { get; set; }
    public long Seq { get; set; }
    public string NextReceipt() => $"{code}-{number}-{++Seq:000000}";

    public async Task<JsonNode> Sync(string type, object data)
    {
        var r = (await Http.Post("/till/sync", new { events = new[] { new { type, data } } })).Ok();
        return r["results"][0]!;
    }
    public async Task OpenShift(long cash = 500000)
    {
        ShiftId = Guid.NewGuid();
        Assert.Equal("done", (string?)(await Sync("shift.open", new { id = ShiftId, userId = Cashier, at = shop.Clock.Now, openingCash = cash }))["status"]);
    }

    /// <summary>The same record a real till sends. Change it to pretend the till is wrong or dishonest.</summary>
    public JsonObject Sale((Guid Variant, long Qty, long Price, int TaxBp)[] items, string method = "cash", Guid? customer = null, string[]? epcs = null, int cartDiscountBp = 0, PricePromo[]? promos = null, object[]? approvals = null, bool offline = false)
    {
        var p = Pricing.Price(new([.. items.Select(i => new PriceLine(i.Variant, Guid.Empty, i.Qty, i.Price, i.TaxBp))], promos ?? [], storeId, DateOnly.FromDateTime(shop.Clock.Now), true, null, cartDiscountBp));
        var rounding = method == "cash" ? Pricing.CashRounding(p.Total, 100) : 0;
        return JsonSerializer.SerializeToNode(new
        {
            id = Guid.NewGuid(), shiftId = ShiftId, receiptNo = NextReceipt(), soldAt = shop.Clock.Now, userId = Cashier, customerId = customer, coupon = (string?)null, cartDiscountBp, cartDiscountAmount = 0,
            gross = p.Gross, discount = p.Discount, tax = p.Tax, total = p.Total, rounding, offline, approvals = approvals ?? [],
            lines = items.Zip(p.Lines, (i, l) => new { id = Guid.NewGuid(), variantId = i.Variant, qty = i.Qty, unitPrice = i.Price, discountBp = 0, discountAmount = 0, discount = l.Discount, discountName = l.DiscountName, taxBp = i.TaxBp, tax = l.Tax, total = l.Total, description = "", epcs = epcs ?? [] }),
            payments = new[] { new { method, amount = p.Total + rounding } },
        })!.AsObject();
    }
}

/// <summary>A database of its own on this computer's SQL Server, at the level of SQL Server 2016, and gone after the tests.</summary>
public sealed class TestDatabase
{
    private static readonly string Server = Environment.GetEnvironmentVariable("SMA_TEST_SQL") ?? @"Server=.\SQLEXPRESS;Integrated Security=true;Encrypt=true;TrustServerCertificate=true";
    public string Name { get; } = "SmaRetailTest_" + Guid.NewGuid().ToString("N");
    public string Connection => In(Name);
    public static string In(string database) => new SqlConnectionStringBuilder(Server) { InitialCatalog = database, Pooling = false }.ToString();

    public Task Make() => Run("master", $"CREATE DATABASE [{Name}]; ALTER DATABASE [{Name}] SET COMPATIBILITY_LEVEL = 130;");

    public async Task Drop()
    {
        SqlConnection.ClearAllPools();
        // A test that restores a backup leaves databases beside its own.
        await Run("master", $"""
            DECLARE @sql nvarchar(max) = N'';
            SELECT @sql += N'ALTER DATABASE ' + QUOTENAME(name) + N' SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ' + QUOTENAME(name) + N';' FROM sys.databases WHERE LEFT(name, LEN('{Name}')) = '{Name}';
            EXEC sp_executesql @sql;
            """);
    }

    public static async Task<object?> Run(string database, string sql, params (string, object)[] values)
    {
        await using var c = new SqlConnection(In(database));
        await c.OpenAsync();
        await using var cmd = new SqlCommand(sql, c) { CommandTimeout = 120 };
        foreach (var (k, v) in values) cmd.Parameters.AddWithValue(k, v);
        return await cmd.ExecuteScalarAsync();
    }
}

/// <summary>A shop set up through the same screens an owner would use: setup code, two-step sign-in, stores, staff, tills.</summary>
public sealed class Shop : IAsyncLifetime
{
    public string Dir { get; } = Path.Combine(Path.GetTempPath(), "sma-test-" + Guid.NewGuid().ToString("N"));
    public TestClock Clock { get; } = new();
    public WebApplicationFactory<Program> App { get; private set; } = null!;
    public Browser Owner { get; private set; } = null!;
    public Guid Lahore { get; private set; }
    public Guid Islamabad { get; private set; }
    public Guid Gst { get; private set; }
    public Guid NoTax { get; private set; }
    public Guid Category { get; private set; }
    public Dictionary<string, Guid> Roles { get; } = [];
    public TestDatabase Database { get; } = new();
    public DatabasePlace Place => new(Database.Connection, Path.Combine(Dir, "backups"));
    public static string NewPassword() => "x" + Secrets.NewToken()[..20].ToLowerInvariant();
    public static string NewPin() { while (true) { var pin = Random.Shared.Next(100_000, 999_999).ToString(); try { Secrets.CheckPin(pin); return pin; } catch (Refuse) { } } }
    private int _people = 200;
    private string _password = "", _secret = "";

    public static WebApplicationFactory<Program> Start(string dir, TestDatabase database, TestClock clock, int signInsPerMinute = 100_000) => new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
    {
        b.UseSetting("DataDir", dir);
        b.UseSetting("ConnectionStrings:SmaRetail", database.Connection.Replace("Pooling=False", "Pooling=True"));
        b.UseSetting("SignInsPerMinute", signInsPerMinute.ToString());
        b.UseSetting("Logging:LogLevel:Default", "Warning");
        b.ConfigureTestServices(s => s.AddSingleton<TimeProvider>(clock));
    });
    public Browser NewBrowser() => Browse(App);
    public static Browser Browse(WebApplicationFactory<Program> app) => new(app.CreateClient(new() { BaseAddress = new("https://localhost"), AllowAutoRedirect = false }));

    public static object SetupForm(string code, string password, string storeCode = "LHR") => new
    {
        code, business = "Test Mart", storeName = "Lahore", storeCode, timeZone = "Asia/Karachi", taxName = "Sales tax", taxBp = 1800, pricesIncludeTax = true, fullName = "The Owner", userName = "theowner", password,
    };

    public async Task InitializeAsync()
    {
        await Database.Make();
        App = Start(Dir, Database, Clock);
        Owner = NewBrowser();
        Assert.True((bool)(await Owner.Get("/state")).Ok()["setupNeeded"]!);
        var password = _password = NewPassword();
        (await Owner.Post("/setup", SetupForm((await File.ReadAllTextAsync(Path.Combine(Dir, "setup-code.txt"))).Trim(), password))).Ok();
        (await Owner.Post("/auth/signin", new { userName = "theowner", password })).Ok();
        (await Owner.Get("/products")).Is(403, "2fa.setup"); // an owner cannot go further without it
        _secret = await TurnOnTwoStep(Owner, password);

        var stores = (await Owner.Get("/admin/stores")).Ok().Body!.AsArray();
        Lahore = (Guid)stores[0]!["id"]!;
        Islamabad = (Guid)(await Owner.Post("/admin/stores", StoreForm("ISB", "Islamabad"))).Ok()["id"]!;
        foreach (var t in (await Owner.Get("/tax-rates")).Ok().Body!.AsArray()) if ((int)t!["rateBp"]! == 1800) Gst = (Guid)t["id"]!; else NoTax = (Guid)t["id"]!;
        Category = (Guid)(await Owner.Post("/categories", new { name = "Things", colour = "#3f6f8f" })).Ok()["id"]!;
        foreach (var r in (await Owner.Get("/admin/roles")).Ok()["roles"].AsArray()) Roles[(string)r!["name"]!] = (Guid)r["id"]!;
    }

    /// <summary>The owner, signed in again with a fresh code if a test moved the clock far enough to end the session.</summary>
    public async Task<Browser> OwnerNow()
    {
        if ((await Owner.Get("/tax-rates")).Status != HttpStatusCode.Unauthorized) return Owner;
        Clock.Forward(TimeSpan.FromSeconds(60)); // a code works only once
        (await Owner.Post("/auth/signin", new { userName = "theowner", password = _password, code = TwoStep(_secret) })).Ok();
        return Owner;
    }

    public static object StoreForm(string code, string name) => new { code, name, address = "", phone = "", taxNumber = "", timeZone = "Asia/Karachi", currency = "Rs", pricesIncludeTax = true, cashRounding = 100, receiptFooter = "", active = true };

    public async Task<string> TurnOnTwoStep(Browser b, string password)
    {
        var secret = (string)(await b.Post("/auth/2fa/start", new { password })).Ok()["secret"]!;
        (await b.Post("/auth/2fa/finish", new { code = TwoStep(secret) })).Ok();
        return secret;
    }
    public string TwoStep(string secret) => Totp.Code(secret, Clock.GetUtcNow().ToUnixTimeSeconds() / 30);

    public async Task<(Guid Id, string UserName, string StaffCode, string FirstPassword)> AddPerson(string role, Guid? store = null)
    {
        var n = Interlocked.Increment(ref _people);
        var r = (await (await OwnerNow()).Post("/admin/users", new { userName = $"person{n}", fullName = $"Person {n}", staffCode = n.ToString(), roleId = Roles[role], storeId = store, active = true })).Ok();
        return ((Guid)r["id"]!, $"person{n}", n.ToString(), (string)r["password"]!);
    }

    /// <summary>Someone who has already chosen their own password and is signed in to the office.</summary>
    public async Task<(Browser Http, Guid Id, string UserName, string Password)> Office(string role, Guid? store = null)
    {
        var p = await AddPerson(role, store);
        var b = NewBrowser();
        (await b.Post("/auth/signin", new { userName = p.UserName, password = p.FirstPassword })).Ok();
        var password = NewPassword();
        (await b.Post("/auth/password", new { current = p.FirstPassword, next = password })).Ok();
        return (b, p.Id, p.UserName, password);
    }

    public async Task<(Guid Id, string StaffCode, string Pin)> TillPerson(string role, Guid store)
    {
        var p = await AddPerson(role, store);
        var pin = NewPin();
        (await (await OwnerNow()).Post($"/admin/users/{p.Id}/pin", new { pin })).Ok();
        return (p.Id, p.StaffCode, pin);
    }

    public async Task<TestTill> OpenTill(Guid? store = null, string role = "Cashier")
    {
        var storeId = store ?? Lahore;
        var made = (await (await OwnerNow()).Post("/admin/tills", new { storeId, name = "Till " + Guid.NewGuid().ToString("N")[..6] })).Ok();
        var b = NewBrowser();
        (await b.Post("/till/enrol", new { code = (string)made["code"]! })).Ok();
        var who = await TillPerson(role, storeId);
        (await b.Post("/till/signin", new { staffCode = who.StaffCode, pin = who.Pin })).Ok();
        var data = (await b.Get("/till/data")).Ok();
        var till = new TestTill(this, b, (Guid)made["id"]!, storeId, storeId == Lahore ? "LHR" : "ISB", (int)data["till"]["number"]!, who.Id);
        await till.OpenShift();
        return till;
    }

    /// <summary>A product with stock. Returns the id of the thing that is sold.</summary>
    public async Task<Guid> Product(long price = 11800, long stock = 100_000, bool rfid = false, bool expiry = false, Guid? store = null, long cost = 5000, string? name = null)
    {
        name ??= "Item " + Guid.NewGuid().ToString("N")[..8];
        var id = (Guid)(await (await OwnerNow()).Post("/products", new
        {
            name, categoryId = Category, taxRateId = Gst, kind = "standard", unit = "pc", soldByWeight = false, trackExpiry = expiry, trackRfid = rfid, active = true,
            variants = new[] { new { label = "", sku = "", price, cost, reorderPoint = 0, reorderQty = 0, active = true } },
        })).Ok()["id"]!;
        var v = (Guid)(await (await OwnerNow()).Get($"/products/{id}")).Ok()["variants"][0]!["id"]!;
        if (stock > 0) (await (await OwnerNow()).Post("/stock/adjust", new { storeId = store ?? Lahore, variantId = v, qty = stock, reason = "Opening" })).Ok();
        return v;
    }

    public async Task<long> OnHand(Guid variant, Guid? store = null) => (await Query<long?>("SELECT OnHand FROM StockLevels WHERE VariantId = @v AND StoreId = @s", ("@v", variant), ("@s", store ?? Lahore))) ?? 0;

    public async Task<T?> Query<T>(string sql, params (string, object)[] values)
    {
        var r = await TestDatabase.Run(Database.Name, sql, values);
        if (r is Guid id && typeof(T) == typeof(string)) return (T)(object)id.ToString();
        return r is null or DBNull ? default : (T)(Nullable.GetUnderlyingType(typeof(T)) is { } t ? Convert.ChangeType(r, t) : Convert.ChangeType(r, typeof(T)));
    }

    public static string Epc() => "3034" + Secrets.NewToken()[..20];

    public async Task DisposeAsync()
    {
        await App.DisposeAsync();
        await Database.Drop();
        try { Directory.Delete(Dir, true); } catch (IOException) { }
    }
}

[CollectionDefinition("shop")]
public sealed class ShopCollection : ICollectionFixture<Shop>;
