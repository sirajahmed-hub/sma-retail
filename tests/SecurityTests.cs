using System.Net;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using SmaRetail.Security;

namespace SmaRetail.Tests;

[Collection("shop")]
public class SecurityTests(Shop shop)
{
    [Fact]
    public async Task The_audit_log_comes_in_pages_newest_first()
    {
        var owner = await shop.OwnerNow();
        var word = "Pages " + Guid.NewGuid().ToString("N")[..8];
        var item = await shop.Product();
        for (var i = 0; i < 5; i++) (await owner.Post("/stock/adjust", new { storeId = shop.Lahore, variantId = item, qty = -1000, reason = word })).Ok();
        async Task<(int Total, long[] Ids)> Page(string ask)
        {
            var a = (await owner.Get($"/admin/audit?q={Uri.EscapeDataString(word)}&{ask}")).Ok();
            return ((int)a["total"]!, [.. a["rows"].AsArray().Select(r => (long)r!["id"]!)]);
        }
        var (total, first) = await Page("size=2");
        var (_, second) = await Page("size=2&page=1");
        Assert.Equal((5, 2, 2), (total, first.Length, second.Length));
        Assert.Equal((await Page("size=4")).Ids, first.Concat(second));
        Assert.Equal(first.Concat(second).OrderDescending(), first.Concat(second));
        Assert.Single((await Page("size=2&page=2")).Ids);
        Assert.Empty((await Page("size=2&page=2000000000")).Ids);
    }

    [Fact]
    public async Task Every_address_is_closed_unless_it_says_otherwise()
    {
        var endpoints = shop.App.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText?.TrimStart('/').StartsWith("api", StringComparison.Ordinal) == true).ToList();
        Assert.True(endpoints.Count > 90);
        var open = new List<string>();
        var stranger = shop.NewBrowser();
        foreach (var e in endpoints)
        {
            var rule = e.Metadata.GetMetadata<AccessRule>();
            Assert.True(rule is not null, $"{e.RoutePattern.RawText} has no access rule");
            var method = e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods.FirstOrDefault() ?? "GET";
            if (rule!.Kind == AccessKind.Open) { open.Add($"{method} /{e.RoutePattern.RawText!.Trim('/')}"); continue; }
            var path = e.RoutePattern.RawText!.Replace("{id:guid}", Guid.NewGuid().ToString()).Replace("{key}", "sales").Replace("{action:regex(^(order|cancel)$)}", "order");
            path = "/" + path.TrimStart('/')["api".Length..].Trim('/');
            var r = await stranger.Send(new HttpMethod(method), path, method is "GET" or "DELETE" ? null : new { });
            Assert.True(r.Status == HttpStatusCode.Unauthorized, $"{method} {path} answered {(int)r.Status} to a stranger");
        }
        // If this list grows, someone opened a door. Make sure it was on purpose.
        Assert.Equal(["GET /api/health", "GET /api/state", "GET /api/{**rest}", "POST /api/auth/signin", "POST /api/auth/signout", "POST /api/setup", "POST /api/till/enrol"],
            open.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task Five_wrong_passwords_lock_the_account_even_for_the_right_one()
    {
        var p = await shop.Office("Manager", shop.Lahore);
        var b = shop.NewBrowser();
        for (var i = 0; i < 5; i++) (await b.Post("/auth/signin", new { userName = p.UserName, password = "not the password" })).Is(401, "auth.failed");
        var locked = await b.Post("/auth/signin", new { userName = p.UserName, password = p.Password });
        var unknown = await b.Post("/auth/signin", new { userName = "nobody-here", password = p.Password });
        locked.Is(401, "auth.failed");
        Assert.Equal((string?)unknown["title"], (string?)locked["title"]); // gives nothing away
        shop.Clock.Forward(TimeSpan.FromMinutes(16));
        (await b.Post("/auth/signin", new { userName = p.UserName, password = p.Password })).Ok();
    }

    [Fact]
    public async Task Another_website_cannot_act_with_someones_cookie()
    {
        var owner = await shop.OwnerNow();
        var body = new { name = "Evil", colour = "#000000" };
        (await owner.Send(HttpMethod.Post, "/categories", body, marked: false)).Is(403, "request.blocked");
        (await owner.Send(HttpMethod.Post, "/categories", body, [("Origin", "https://evil.example")])).Is(403, "request.blocked");
        (await owner.Send(HttpMethod.Post, "/categories", body, [("Origin", "https://localhost")])).Ok();
    }

    [Fact]
    public async Task Cookies_cannot_be_read_by_scripts_or_sent_in_the_clear()
    {
        var p = await shop.Office("Manager");
        var r = await shop.NewBrowser().Post("/auth/signin", new { userName = p.UserName, password = p.Password });
        var cookie = Assert.Single(r.Raw.Headers.GetValues("Set-Cookie"));
        Assert.StartsWith("__Host-sma_session=", cookie);
        foreach (var part in (string[])["httponly", "secure", "samesite=strict", "path=/"]) Assert.Contains(part, cookie.ToLowerInvariant());
        Assert.DoesNotContain("domain=", cookie.ToLowerInvariant());
        // The token itself is nowhere in the database, only its hash.
        var token = cookie.Split('=', 2)[1].Split(';')[0];
        Assert.Equal(1, await shop.Query<long>("SELECT count(*) FROM Sessions WHERE TokenHash = @h", ("@h", Secrets.HashToken(token))));
        Assert.Equal(0, await shop.Query<long>("SELECT count(*) FROM Sessions WHERE TokenHash = @h", ("@h", token)));
    }

    [Fact]
    public async Task Pages_carry_headers_that_stop_injected_scripts_and_framing()
    {
        foreach (var path in (string[])["/state", "/nothing-here"])
        {
            var h = (await shop.NewBrowser().Get(path)).Raw.Headers;
            var csp = Assert.Single(h.GetValues("Content-Security-Policy"));
            Assert.Contains("default-src 'none'", csp); Assert.Contains("script-src 'self'", csp); Assert.Contains("frame-ancestors 'none'", csp);
            Assert.DoesNotContain("unsafe", csp);
            Assert.Equal("nosniff", Assert.Single(h.GetValues("X-Content-Type-Options")));
            Assert.Equal("no-store", h.CacheControl!.ToString());
        }
    }

    [Fact]
    public async Task Plain_http_from_another_computer_is_refused()
    {
        async Task<int> Ask(string ip, string host, string scheme, string path, string method = "GET") =>
            (await shop.App.Server.SendAsync(c => { c.Connection.RemoteIpAddress = IPAddress.Parse(ip); c.Request.Scheme = scheme; c.Request.Host = new(host); c.Request.Path = path; c.Request.Method = method; })).Response.StatusCode;
        Assert.Equal(403, await Ask("192.168.1.50", "localhost", "http", "/api/state"));
        Assert.Equal(403, await Ask("192.168.1.50", "localhost", "http", "/api/auth/signin", "POST"));
        Assert.Equal(308, await Ask("192.168.1.50", "localhost", "http", "/till"));
        Assert.Equal(200, await Ask("192.168.1.50", "localhost", "https", "/api/state"));
        Assert.Equal(200, await Ask("127.0.0.1", "localhost", "http", "/api/state"));
        Assert.Equal(400, await Ask("127.0.0.1", "evil.example", "http", "/api/state")); // a hostile name pointing here
    }

    [Fact]
    public async Task Two_step_sign_in_needs_the_code_and_each_code_works_once()
    {
        var p = await shop.Office("Manager");
        var secret = await shop.TurnOnTwoStep(p.Http, p.Password);
        var used = shop.TwoStep(secret); // the one just used to turn it on
        var b = shop.NewBrowser();
        Assert.True((bool)(await b.Post("/auth/signin", new { userName = p.UserName, password = p.Password })).Ok()["needCode"]!);
        (await b.Get("/products")).Is(401, "auth.required");
        (await b.Post("/auth/signin", new { userName = p.UserName, password = p.Password, code = used })).Is(401, "auth.code");
        shop.Clock.Forward(TimeSpan.FromSeconds(60));
        (await b.Post("/auth/signin", new { userName = p.UserName, password = p.Password, code = shop.TwoStep(secret) })).Ok();
        (await b.Get("/products")).Ok();
        Assert.Equal(0, await shop.Query<long>("SELECT count(*) FROM Users WHERE TotpSecret = @s", ("@s", secret))); // sealed, not stored as it is
    }

    [Fact]
    public async Task Recovery_codes_work_once_and_still_work_on_a_new_computer()
    {
        var p = await shop.Office("Manager");
        var secret = (string)(await p.Http.Post("/auth/2fa/start", new { password = p.Password })).Ok()["secret"]!;
        var codes = (await p.Http.Post("/auth/2fa/finish", new { code = shop.TwoStep(secret) })).Ok()["recoveryCodes"].AsArray().Select(c => (string)c!).ToList();
        Task<Answer> With(string code) => shop.NewBrowser().Post("/auth/signin", new { userName = p.UserName, password = p.Password, code });
        (await With(codes[0])).Ok();
        (await With(codes[0])).Is(401, "auth.code");
        await shop.Query<long>("UPDATE Users SET TotpSecret = 'sealed on a computer that is gone' WHERE Id = @i; SELECT 1", ("@i", p.Id));
        (await With(codes[1])).Ok();
    }

    [Fact]
    public async Task A_locked_out_owner_can_be_rescued_from_the_server_itself()
    {
        var p = await shop.Office("Manager");
        await shop.TurnOnTwoStep(p.Http, p.Password);
        using var scope = shop.App.Services.CreateScope();
        var rescue = scope.ServiceProvider.GetRequiredService<SignInService>();
        Assert.Null(await rescue.Rescue("nobody-here"));
        var once = await rescue.Rescue(p.UserName);
        (await p.Http.Get("/products")).Is(401, "auth.required");
        var b = shop.NewBrowser();
        (await b.Post("/auth/signin", new { userName = p.UserName, password = once })).Ok();
        (await b.Get("/products")).Is(403, "password.change");
    }

    [Fact]
    public async Task A_role_can_do_only_what_it_says()
    {
        var keeper = (await shop.Office("Stock keeper", shop.Lahore)).Http;
        (await keeper.Get("/stock")).Ok();
        // The home page gives them their own work, and no sales figures.
        var home = (await keeper.Get("/dashboard")).Ok();
        Assert.NotNull(home["work"]!["moves"]);
        foreach (var hidden in (string[])["days", "top", "payments", "owedToUs", "weOwe"]) Assert.Null(home[hidden]);
        Assert.Null((await (await shop.OwnerNow()).Get("/dashboard")).Ok()["work"]);
        foreach (var path in (string[])["/admin/users", "/admin/settings", "/admin/audit", "/admin/backups", "/money/accounts", "/sales?from=2026-01-01&to=2026-12-31", "/customers", "/reports/profit?from=2026-01-01&to=2026-12-31"])
            Assert.Equal(403, (int)(await keeper.Get(path)).Status);
        (await keeper.Post("/prices", new { variantIds = new[] { Guid.NewGuid() }, changeBp = -5000, roundTo = 100, apply = true })).Is(403, "auth.denied");
    }

    [Fact]
    public async Task Someone_at_one_store_cannot_reach_another()
    {
        var m = (await shop.Office("Manager", shop.Lahore)).Http;
        var v = await shop.Product(store: shop.Islamabad);
        (await m.Get($"/stock?storeId={shop.Islamabad}")).Is(403, "store.denied");
        (await m.Post("/stock/adjust", new { storeId = shop.Islamabad, variantId = v, qty = 1000, reason = "x" })).Is(403, "store.denied");
        (await m.Get($"/sales?from=2026-01-01&to=2030-12-31&storeId={shop.Islamabad}")).Is(403, "store.denied");
        var t = await shop.OpenTill(shop.Islamabad);
        var s = t.Sale([(v, 1000, 11800, 1800)]);
        Assert.Equal("done", (string?)(await t.Sync("sale", s))["status"]);
        (await m.Get($"/sales/{(Guid)s["id"]!}")).Is(403, "store.denied");
        (await m.Get($"/sales/{(Guid)s["id"]!}/receipt")).Is(403, "store.denied");
        // Nor does the whole number of a receipt open another store's sale.
        Assert.Empty((await m.Get($"/sales?from=2026-01-01&to=2030-12-31&q={(string)s["receiptNo"]!}")).Ok()["rows"].AsArray());
        // Asking for "all stores" means all of theirs, not everyone's.
        var seen = (await m.Get("/sales?from=2026-01-01&to=2030-12-31")).Ok()["rows"].AsArray();
        Assert.DoesNotContain(seen, r => (string)r!["store"]! == "Islamabad");
    }

    [Fact]
    public async Task Nobody_can_give_themselves_more_rights()
    {
        var owner = await shop.OwnerNow();
        var roleId = (Guid)(await owner.Post("/admin/roles", new { name = "Team lead " + Guid.NewGuid().ToString("N")[..5], permissions = new[] { "staff", "reports" }, requireTwoFactor = false })).Ok()["id"]!;
        shop.Roles["lead"] = roleId;
        var lead = await shop.Office("lead");
        (await lead.Http.Post("/admin/roles", new { name = "Mine", permissions = new[] { "staff", "money" }, requireTwoFactor = false })).Is(403, "auth.denied");
        Assert.Equal(403, (int)(await lead.Http.Post("/admin/users", new { userName = "boss2", fullName = "B", roleId = shop.Roles["Admin"], active = true })).Status);
        (await lead.Http.Put($"/admin/roles/{roleId}", new { name = "Mine", permissions = new[] { "staff" }, requireTwoFactor = false })).Is(400, "staff.self");
        var boss = (await owner.Get("/admin/users?q=theowner")).Ok()["rows"].AsArray().First(u => (string)u!["userName"]! == "theowner")!;
        (await lead.Http.Post($"/admin/users/{(Guid)boss["id"]!}/password")).Is(403, "auth.denied"); // taking over a stronger account
        (await lead.Http.Post($"/admin/users/{(Guid)boss["id"]!}/2fa-reset")).Is(403, "auth.denied");
    }

    [Fact]
    public async Task Someone_at_one_store_cannot_change_what_every_store_uses()
    {
        var owner = await shop.OwnerNow();
        shop.Roles["store admin"] = (Guid)(await owner.Post("/admin/roles", new { name = "Store admin " + Guid.NewGuid().ToString("N")[..5], permissions = new[] { "settings", "staff", "money" }, requireTwoFactor = false })).Ok()["id"]!;
        var a = (await shop.Office("store admin", shop.Lahore)).Http;
        (await a.Put("/admin/settings", new Dictionary<string, string> { ["stock.oversell"] = "allow" })).Is(403, "store.denied");
        (await a.Post("/admin/tax-rates", new { name = "Zero", rateBp = 0, active = true })).Is(403, "store.denied");
        (await a.Put($"/admin/tax-rates/{shop.Gst}", new { name = "Zero", rateBp = 0, active = true })).Is(403, "store.denied");
        (await a.Post("/admin/roles", new { name = "Another", permissions = new[] { "money" }, requireTwoFactor = false })).Is(403, "store.denied");
        (await a.Post("/money/accounts", new { name = "Shared", kind = "bank", storeId = (Guid?)null, active = true })).Is(403, "store.denied");
        (await a.Post("/money/accounts", new { name = "Ours", kind = "cash", storeId = shop.Lahore, active = true })).Ok();
        (await a.Post("/admin/stores", Shop.StoreForm("NEW", "New"))).Is(403, "store.denied");
    }

    [Fact]
    public async Task A_till_pin_never_opens_the_office()
    {
        var t = await shop.OpenTill(role: "Manager");
        (await t.Http.Get("/products")).Is(401, "auth.password");
        (await t.Http.Get("/sales?from=2026-01-01&to=2026-12-31")).Is(401, "auth.password");
        var (_, code, pin) = await shop.TillPerson("Cashier", shop.Lahore);
        (await shop.NewBrowser().Post("/till/signin", new { staffCode = code, pin })).Is(401, "till.unknown"); // a PIN is useless on any other device
        (await t.Http.Post("/till/signin", new { staffCode = code, pin = pin[..5] + (char)('0' + (pin[5] - '0' + 1) % 10) })).Is(401, "auth.failed");
    }

    [Fact]
    public async Task Someone_from_another_store_is_told_so_but_only_with_the_right_pin()
    {
        var t = await shop.OpenTill();
        var (id, code, pin) = await shop.TillPerson("Cashier", shop.Islamabad);
        (await t.Http.Post("/till/signin", new { staffCode = code, pin = Shop.NewPin() })).Is(401, "auth.failed");
        (await t.Http.Post("/till/signin", new { staffCode = "999999", pin })).Is(401, "auth.failed");
        (await t.Http.Post("/till/signin", new { staffCode = code, pin })).Is(403, "till.otherstore");
        Assert.Equal(0L, await shop.Query<long>("SELECT count(*) FROM Sessions WHERE UserId = @u", ("@u", id)));
        var boss = await shop.TillPerson("Supervisor", shop.Islamabad);
        (await t.Http.Post("/till/approve", new { staffCode = boss.StaffCode, pin = boss.Pin, permission = "discount" })).Is(403, "till.otherstore");
        for (var i = 0; i < 5; i++) (await t.Http.Post("/till/signin", new { staffCode = code, pin = Shop.NewPin() })).Is(401, "auth.failed");
        (await t.Http.Post("/till/signin", new { staffCode = code, pin })).Is(401, "auth.failed"); // locked, like anyone else
    }

    [Fact]
    public async Task A_cashier_can_change_their_own_pin_at_the_till()
    {
        var t = await shop.OpenTill();
        var (_, code, pin) = await shop.TillPerson("Cashier", shop.Lahore);
        var next = Shop.NewPin();
        (await t.Http.Post("/till/signin", new { staffCode = code, pin })).Ok();
        (await t.Http.Post("/till/pin", new { current = next, next })).Is(401, "auth.failed"); // the old PIN is needed
        (await t.Http.Get("/till/data")).Ok(); // and a wrong one does not end the session
        (await t.Http.Post("/till/pin", new { current = pin, next = "123456" })).Is(400, "pin.weak");
        (await t.Http.Post("/till/pin", new { current = pin, next = pin })).Is(400, "pin.same");
        var elsewhere = await shop.OpenTill();
        (await elsewhere.Http.Post("/till/signin", new { staffCode = code, pin })).Ok();
        (await t.Http.Post("/till/pin", new { current = pin, next })).Ok();
        (await t.Http.Get("/till/data")).Ok();
        (await elsewhere.Http.Post("/till/pin", new { current = next, next = pin })).Is(401, "auth.required"); // signed out on the other till
        (await t.Http.Post("/till/signin", new { staffCode = code, pin })).Is(401, "auth.failed");
        (await t.Http.Post("/till/signin", new { staffCode = code, pin = next })).Ok();
        for (var i = 0; i < 5; i++) (await t.Http.Post("/till/pin", new { current = pin, next = Shop.NewPin() })).Is(401, "auth.failed");
        (await t.Http.Post("/till/pin", new { current = next, next = Shop.NewPin() })).Is(401, "auth.failed"); // five wrong tries lock the account
        (await (await shop.Office("Manager")).Http.Post("/till/pin", new { current = pin, next })).Is(401, "till.unknown");
    }

    [Fact]
    public async Task People_keep_their_own_details_right_but_cannot_take_a_colleagues_name()
    {
        var t = await shop.OpenTill();
        var a = await shop.Office("Stock keeper", shop.Lahore);
        var b = await shop.Office("Manager", shop.Lahore);
        var name = "Ayesha Khan " + Guid.NewGuid().ToString("N")[..6];
        Assert.Equal(name, (string)(await a.Http.Put("/auth/profile", new { fullName = "  " + name.Replace(" ", "   ") + " ", phone = "0300 1234567" })).Ok()["fullName"]!);
        foreach (var copy in (string[])[name, name.ToUpperInvariant(), name.Replace(" ", "  "), name.Insert(3, "\u200b")])
            (await b.Http.Put("/auth/profile", new { fullName = copy, phone = "" })).Is(409, "staff.samename");
        (await b.Http.Put("/auth/profile", new { fullName = " \u200b ", phone = "" })).Is(400, "field.required");
        // Anything more than a name and a phone number is ignored.
        (await t.Http.Put("/auth/profile", new { fullName = "Till " + name, phone = "1", roleId = shop.Roles["Admin"], userName = "theowner2", staffCode = "1", storeId = (Guid?)null })).Ok();
        Assert.Equal("Cashier", await shop.Query<string>("SELECT r.Name FROM Users u JOIN Roles r ON r.Id = u.RoleId WHERE u.FullName = @n AND u.StoreId IS NOT NULL AND u.UserName <> 'theowner2'", ("@n", "Till " + name)));
        (await shop.NewBrowser().Put("/auth/profile", new { fullName = "Nobody", phone = "" })).Is(401, "auth.required");
        // Someone who manages staff sees the phone, and saving without one leaves it alone.
        var owner = await shop.OwnerNow();
        string Phone(Answer list) => (string)list["rows"].AsArray().First(u => (Guid)u!["id"]! == a.Id)!["phone"]!;
        Assert.Equal("0300 1234567", Phone((await owner.Get("/admin/users?q=" + a.UserName)).Ok()));
        (await owner.Put($"/admin/users/{a.Id}", new { userName = a.UserName, fullName = name, staffCode = a.UserName["person".Length..], roleId = shop.Roles["Stock keeper"], storeId = shop.Lahore, active = true })).Ok();
        Assert.Equal("0300 1234567", Phone((await owner.Get("/admin/users?q=" + a.UserName)).Ok()));
    }

    private static (string, string)[] As(Guid till) => [("X-SMA-Till", till.ToString())];
    private async Task<(Guid Id, string Code)> NewTill(Guid store)
    {
        var t = (await (await shop.OwnerNow()).Post("/admin/tills", new { storeId = store, name = "Till " + Guid.NewGuid().ToString("N")[..6] })).Ok();
        return ((Guid)t["id"]!, (string)t["code"]!);
    }

    [Fact]
    public async Task One_browser_can_open_several_tills_and_never_mixes_them()
    {
        var (a, b, c) = (await NewTill(shop.Lahore), await NewTill(shop.Islamabad), await NewTill(shop.Lahore));
        var web = shop.NewBrowser();
        Task<Answer> Get(Guid till, string path) => web.Send(HttpMethod.Get, path, null, As(till));
        Task<Answer> Post(Guid till, string path, object body) => web.Send(HttpMethod.Post, path, body, As(till));
        (await web.Post("/till/enrol", new { code = a.Code })).Ok();
        (await web.Post("/till/enrol", new { code = b.Code })).Ok();

        // It is whichever one the page says, and only ones it was set up for.
        Assert.Equal(a.Id, (Guid)(await Get(a.Id, "/till/data")).Ok()["till"]["id"]!);
        Assert.Equal(b.Id, (Guid)(await Get(b.Id, "/till/data")).Ok()["till"]["id"]!);
        (await Get(c.Id, "/till/data")).Is(401, "till.unknown");
        (await web.Send(HttpMethod.Get, "/till/data", null, [("X-SMA-Till", "nonsense")])).Is(401, "till.unknown");
        (await web.Get("/till/reads?asTill=" + c.Id)).Is(401, "till.unknown");

        // The list shows every till, and which are ready here. A browser that is no till at all gets nothing.
        var list = (await web.Get("/till/choices")).Ok().Body!.AsArray();
        bool Ready(Guid id) => (bool)list.First(t => (Guid)t!["id"]! == id)!["ready"]!;
        Assert.Equal((true, true, false), (Ready(a.Id), Ready(b.Id), Ready(c.Id)));
        (await shop.NewBrowser().Get("/till/choices")).Is(401, "till.unknown");

        // Each till takes only its own store's people, and a sign-in at one is not a sign-in at another.
        var (lhr, isb) = (await shop.TillPerson("Cashier", shop.Lahore), await shop.TillPerson("Cashier", shop.Islamabad));
        (await Post(b.Id, "/till/signin", new { staffCode = lhr.StaffCode, pin = lhr.Pin })).Is(403, "till.otherstore");
        (await Post(a.Id, "/till/signin", new { staffCode = lhr.StaffCode, pin = lhr.Pin })).Ok();
        (await Get(a.Id, "/till/sales")).Ok();
        (await Get(b.Id, "/till/sales")).Is(401, "auth.required");
        Assert.NotNull((await Get(a.Id, "/state")).Ok().Body!["user"]);
        Assert.Null((await Get(b.Id, "/state")).Ok().Body!["user"]);

        // A shift opened as one till belongs to that till alone.
        var shift = Guid.NewGuid();
        var sent = (await Post(a.Id, "/till/sync", new { events = new[] { new { type = "shift.open", data = new { id = shift, userId = lhr.Id, at = shop.Clock.Now, openingCash = 500000 } } } })).Ok();
        Assert.Equal("done", (string)sent["results"][0]!["status"]!);
        Assert.Equal(a.Id, Guid.Parse((await shop.Query<string>("SELECT TillId FROM Shifts WHERE Id = @s", ("@s", shift)))!));
        Assert.Null((await Get(b.Id, "/till/data")).Ok().Body!["shift"]);
        (await Post(b.Id, "/till/signin", new { staffCode = isb.StaffCode, pin = isb.Pin })).Ok();
        (await Get(a.Id, "/till/sales")).Is(401, "auth.required"); // one person at a time in one browser

        // Blocking one leaves the other working.
        (await (await shop.OwnerNow()).Post($"/admin/tills/{a.Id}/block")).Ok();
        (await Get(a.Id, "/till/data")).Is(401, "till.unknown");
        (await Get(b.Id, "/till/data")).Ok();
    }

    [Fact]
    public async Task A_setup_code_opens_only_the_till_that_was_chosen_and_never_one_in_a_closed_store()
    {
        var owner = await shop.OwnerNow();
        var (a, b) = (await NewTill(shop.Lahore), await NewTill(shop.Islamabad));
        var web = shop.NewBrowser();
        // The code of one till typed for another is refused, and is not used up.
        var wrong = await web.Post("/till/enrol", new { code = b.Code, tillId = a.Id });
        wrong.Is(409, "till.othercode");
        (await web.Get("/till/choices")).Is(401, "till.unknown");
        (await web.Post("/till/enrol", new { code = a.Code, tillId = a.Id })).Ok();
        (await web.Post("/till/enrol", new { code = b.Code, tillId = b.Id })).Ok();

        // A store of its own that is then switched off: its tills cannot be set up, and nobody signs in there.
        object Store(bool active) => new { code = "SHUT", name = "Closed branch", timeZone = "Asia/Karachi", currency = "Rs", pricesIncludeTax = true, cashRounding = 100, active };
        var store = (Guid)(await owner.Post("/admin/stores", Store(true))).Ok()["id"]!;
        var (c, d) = (await NewTill(store), await NewTill(store));
        var who = await shop.TillPerson("Cashier", store);
        (await web.Post("/till/enrol", new { code = c.Code, tillId = c.Id })).Ok();
        (await owner.Put($"/admin/stores/{store}", Store(false))).Ok();
        (await web.Post("/till/enrol", new { code = d.Code, tillId = d.Id })).Is(403, "store.off");
        (await web.Post("/till/enrol", new { code = d.Code })).Is(403, "store.off");
        Task<Answer> In() => web.Send(HttpMethod.Post, "/till/signin", new { staffCode = who.StaffCode, pin = who.Pin }, As(c.Id));
        (await In()).Is(403, "store.off");
        // Switched on again, both work.
        (await owner.Put($"/admin/stores/{store}", Store(true))).Ok();
        (await In()).Ok();
        (await web.Post("/till/enrol", new { code = d.Code, tillId = d.Id })).Ok();
        (await owner.Put($"/admin/stores/{store}", Store(false))).Ok(); // leaves the other tests their two stores
    }

    [Fact]
    public async Task A_blocked_till_stops_at_once_and_a_setup_code_works_once()
    {
        var t = await shop.OpenTill();
        var owner = await shop.OwnerNow();
        (await owner.Post($"/admin/tills/{t.Id}/block")).Ok();
        (await t.Http.Get("/till/sales")).Is(401, "till.unknown");
        (await t.Http.Post("/till/sync", new { events = new[] { new { type = "cash", data = new { } } } })).Is(401, "till.unknown");
        var code = (string)(await owner.Post($"/admin/tills/{t.Id}/code")).Ok()["code"]!;
        (await shop.NewBrowser().Post("/till/enrol", new { code })).Ok();
        (await shop.NewBrowser().Post("/till/enrol", new { code })).Is(401, "till.code");
        code = (string)(await owner.Post($"/admin/tills/{t.Id}/code")).Ok()["code"]!;
        shop.Clock.Forward(TimeSpan.FromMinutes(16));
        (await shop.NewBrowser().Post("/till/enrol", new { code })).Is(401, "till.code");

        // The codes of a demo have no time limit. They still work once, and blocking the till ends them.
        async Task<string> Lasting()
        {
            var made = (string)(await owner.Post($"/admin/tills/{t.Id}/code")).Ok()["code"]!;
            await shop.Query<long?>("UPDATE Tills SET EnrolCodeExpires = @e WHERE Id = @t", ("@e", SmaRetail.Services.Seed.NoLimit), ("@t", t.Id));
            return made;
        }
        code = await Lasting();
        shop.Clock.Forward(TimeSpan.FromDays(3));
        (await shop.NewBrowser().Post("/till/enrol", new { code })).Ok();
        (await shop.NewBrowser().Post("/till/enrol", new { code })).Is(401, "till.code");
        owner = await shop.OwnerNow();
        code = await Lasting();
        (await owner.Post($"/admin/tills/{t.Id}/block")).Ok();
        (await shop.NewBrowser().Post("/till/enrol", new { code })).Is(401, "till.code");
    }

    [Fact]
    public async Task Sessions_end_when_idle_when_switched_off_and_when_the_password_changes()
    {
        var p = await shop.Office("Manager");
        var other = shop.NewBrowser();
        (await other.Post("/auth/signin", new { userName = p.UserName, password = p.Password })).Ok();
        (await p.Http.Post("/auth/password", new { current = p.Password, next = Shop.NewPassword() })).Ok();
        (await other.Get("/products")).Is(401, "auth.required");
        (await p.Http.Get("/products")).Ok();
        (await (await shop.OwnerNow()).Put($"/admin/users/{p.Id}", new { userName = p.UserName, fullName = "Gone", staffCode = p.UserName["person".Length..], roleId = shop.Roles["Manager"], active = false })).Ok();
        (await p.Http.Get("/products")).Is(401, "auth.required");
        var idle = await shop.Office("Manager");
        shop.Clock.Forward(TimeSpan.FromMinutes(31));
        (await idle.Http.Get("/products")).Is(401, "auth.required");
    }

    [Fact]
    public async Task Someone_disabled_can_come_back_and_someone_removed_cannot()
    {
        var owner = await shop.OwnerNow();
        var p = await shop.Office("Manager");
        var code = (string)(await owner.Get("/admin/users?q=" + p.UserName)).Ok()["rows"]![0]!["staffCode"]!;
        Task<Answer> In(string password) => shop.NewBrowser().Post("/auth/signin", new { userName = p.UserName, password });

        // Disabled: signed out at once, and nobody gets in until they are let in again.
        (await owner.Post($"/admin/users/{p.Id}/active", new { active = false })).Ok();
        (await p.Http.Get("/products")).Is(401, "auth.required");
        (await In(p.Password)).Is(401, "auth.failed");
        Assert.False((bool)(await owner.Get("/admin/users?q=" + p.UserName)).Ok()["rows"]![0]!["active"]!);
        (await owner.Post($"/admin/users/{p.Id}/active", new { active = true })).Ok();
        (await In(p.Password)).Ok();

        // Nobody does this to themselves, and nobody without the right to manage staff does it at all.
        var self = (Guid)(await owner.Get("/admin/users?q=theowner")).Ok()["rows"].AsArray().First(u => (string)u!["userName"]! == "theowner")!["id"]!;
        (await owner.Post($"/admin/users/{self}/active", new { active = false })).Is(400, "staff.self");
        (await owner.Delete($"/admin/users/{self}")).Is(400, "staff.self");
        var stranger = await shop.Office("Manager");
        (await stranger.Http.Post($"/admin/users/{p.Id}/active", new { active = false })).Is(403, "auth.denied");
        (await stranger.Http.Delete($"/admin/users/{p.Id}")).Is(403, "auth.denied");

        // Removed: gone from the list with nothing left to sign in with, but the name stays for receipts and records.
        (await owner.Delete($"/admin/users/{p.Id}")).Ok();
        (await In(p.Password)).Is(401, "auth.failed");
        Assert.Equal(0, (int)(await owner.Get("/admin/users?q=" + p.UserName)).Ok()["total"]!);
        Assert.Equal(1, await shop.Query<int>("SELECT COUNT(*) FROM Users WHERE Id = @id AND FullName <> '' AND PasswordHash = '' AND PinHash IS NULL AND TotpSecret IS NULL AND Phone = '' AND Active = 0", ("@id", p.Id)));
        (await owner.Post($"/admin/users/{p.Id}/active", new { active = true })).Is(404, "not.found");
        (await owner.Post($"/admin/users/{p.Id}/password", new { password = Shop.NewPassword(), keep = true })).Is(404, "not.found");

        // The user name and the staff number are free for someone new, who signs in as themselves.
        var fresh = Shop.NewPassword();
        var next = (Guid)(await owner.Post("/admin/users", new { userName = p.UserName, fullName = "Someone New", staffCode = code, roleId = shop.Roles["Manager"], storeId = shop.Lahore, active = true, password = fresh, keep = true })).Ok()["id"]!;
        Assert.NotEqual(p.Id, next);
        (await In(p.Password)).Is(401, "auth.failed");
        (await In(fresh)).Ok();
    }

    [Fact]
    public async Task A_removed_cashier_cannot_use_the_till_and_their_receipts_keep_their_name()
    {
        var owner = await shop.OwnerNow();
        var t = await shop.OpenTill();
        var item = await shop.Product();
        async Task<(string Name, string Code)> Who() { var u = (await owner.Get("/admin/users?size=200")).Ok()["rows"].AsArray().First(u => (Guid)u!["id"]! == t.Cashier)!; return ((string)u["fullName"]!, (string)u["staffCode"]!); }
        var who = await Who();
        var sold = t.Sale([(item, 1000, 11800, 1800)]);
        Assert.Equal("done", (string?)(await t.Sync("sale", sold))["status"]);

        (await owner.Delete($"/admin/users/{t.Cashier}")).Ok();
        (await t.Http.Get("/till/sales")).Is(401, "auth.required");
        Assert.Equal(who.Name, (string)(await owner.Get("/sales?from=2020-01-01&to=2020-01-02&q=" + (string)sold["receiptNo"]!)).Ok()["rows"]![0]!["cashier"]!);

        // A sale they made while the till was offline is not lost. It comes in with the next cashier, marked for someone to look at.
        var late = t.Sale([(item, 1000, 11800, 1800)], offline: true);
        var next = await shop.TillPerson("Cashier", shop.Lahore);
        (await t.Http.Post("/till/signin", new { staffCode = next.StaffCode, pin = next.Pin })).Ok();
        Assert.Equal("done", (string?)(await t.Sync("sale", late))["status"]);
        Assert.Contains("staff", (string)(await owner.Get("/sales?from=2020-01-01&to=2020-01-02&q=" + (string)late["receiptNo"]!)).Ok()["rows"]![0]!["flags"]!);

        // Removed people take no place among the cashiers.
        var before = (int)(await owner.Get("/admin/users")).Ok()["cashiers"]!;
        var again = await shop.TillPerson("Cashier", shop.Lahore);
        Assert.Equal(before + 1, (int)(await owner.Get("/admin/users")).Ok()["cashiers"]!);
        (await owner.Delete($"/admin/users/{again.Id}")).Ok();
        Assert.Equal(before, (int)(await owner.Get("/admin/users")).Ok()["cashiers"]!);
    }

    [Fact]
    public async Task A_page_that_updates_by_itself_does_not_keep_a_sign_in_alive()
    {
        var (left, used) = (await shop.Office("Manager"), await shop.Office("Manager"));
        for (var i = 0; i < 3; i++)
        {
            shop.Clock.Forward(TimeSpan.FromMinutes(9));
            (await left.Http.Send(HttpMethod.Get, "/live", headers: [("X-SMA-Auto", "1")])).Ok();
            (await used.Http.Get("/products")).Ok();
        }
        shop.Clock.Forward(TimeSpan.FromMinutes(4)); // 31 minutes since anyone touched the first one
        (await left.Http.Send(HttpMethod.Get, "/live", headers: [("X-SMA-Auto", "1")])).Is(401, "auth.required");
        (await used.Http.Get("/products")).Ok();
    }

    [Fact]
    public async Task Weak_passwords_and_pins_are_refused()
    {
        var p = await shop.AddPerson("Manager");
        var b = shop.NewBrowser();
        (await b.Post("/auth/signin", new { userName = p.UserName, password = p.FirstPassword })).Ok();
        (await b.Get("/products")).Is(403, "password.change"); // the one-time password opens nothing
        foreach (var weak in (string[])["short", "aaaaaaaaaaaaaa", "password123456", p.UserName + "-long-enough", p.FirstPassword])
            Assert.Equal(400, (int)(await b.Post("/auth/password", new { current = p.FirstPassword, next = weak })).Status);
        var owner = await shop.OwnerNow();
        foreach (var pin in (string[])["12345", "123456", "111111", "987654", "121212", "12345a"])
            Assert.Equal(400, (int)(await owner.Post($"/admin/users/{p.Id}/pin", new { pin })).Status);
    }

    [Fact]
    public async Task An_admin_changes_anyones_password_and_everyone_their_own()
    {
        var owner = await shop.OwnerNow();
        Task<Answer> In(string userName, string password, Browser? b = null) => (b ?? shop.NewBrowser()).Post("/auth/signin", new { userName, password });
        var p = await shop.Office("Manager");
        var path = $"/admin/users/{p.Id}/password";

        // The same rules as for a password of one's own, and a refused one changes nothing.
        foreach (var weak in (string[])["short", "aaaaaaaaaaaaaa", "password123456", p.UserName + "-long-enough"]) Assert.Equal(400, (int)(await owner.Post(path, new { password = weak })).Status);
        (await p.Http.Get("/products")).Ok();

        // They choose their own at the next sign-in, unless the admin says they may keep it.
        var given = Shop.NewPassword();
        Assert.Null((string?)(await owner.Post(path, new { password = given })).Ok()["password"]);
        (await p.Http.Get("/products")).Is(401, "auth.required"); // signed out everywhere
        (await In(p.UserName, p.Password)).Is(401, "auth.failed");
        var b = shop.NewBrowser();
        (await In(p.UserName, given, b)).Ok();
        (await b.Get("/products")).Is(403, "password.change");
        var own = Shop.NewPassword();
        (await b.Post("/auth/password", new { current = given, next = own })).Ok();
        (await b.Get("/products")).Ok();
        var kept = Shop.NewPassword();
        (await owner.Post(path, new { password = kept, keep = true })).Ok();
        b = shop.NewBrowser();
        (await In(p.UserName, kept, b)).Ok();
        (await b.Get("/products")).Ok();

        // It also opens an account that wrong tries have locked. The password itself is in no answer and no record.
        for (var i = 0; i < 5; i++) await In(p.UserName, "not the password");
        (await In(p.UserName, kept)).Is(401, "auth.failed");
        (await owner.Post(path, new { password = own, keep = true })).Ok();
        (await In(p.UserName, own)).Ok();
        Assert.Equal(0, await shop.Query<long>("SELECT count(*) FROM Audit WHERE Detail LIKE '%' + @a + '%' OR Detail LIKE '%' + @b + '%'", ("@a", kept), ("@b", own)));

        // Nobody without the right to manage staff can do it, and nobody does it to themselves without the old password.
        (await b.Post($"/admin/users/{p.Id}/password", new { password = given })).Is(401, "auth.required");
        var stranger = await shop.Office("Manager");
        (await stranger.Http.Post(path, new { password = given })).Is(403, "auth.denied");
        var self = (Guid)(await owner.Get("/admin/users?q=theowner")).Ok()["rows"].AsArray().First(u => (string)u!["userName"]! == "theowner")!["id"]!;
        (await owner.Post($"/admin/users/{self}/password", new { password = given })).Is(400, "staff.self");
    }

    [Fact]
    public async Task Someone_new_can_start_with_the_pin_and_password_they_were_given()
    {
        var owner = await shop.OwnerNow();
        var (n, pin, password) = (Guid.NewGuid().ToString("N")[..8], Shop.NewPin(), Shop.NewPassword());
        object New(string name, string role, string? pin = null, string? password = null, bool keep = false) => new { userName = name + n, fullName = $"{name} {n}", roleId = shop.Roles[role], storeId = shop.Lahore, active = true, pin, password, keep };

        // A bad PIN or password adds nobody.
        (await owner.Post("/admin/users", New("bad", "Cashier", "111111"))).Is(400, "pin.weak");
        (await owner.Post("/admin/users", New("bad", "Manager", password: "short"))).Is(400, "password.short");
        Assert.Equal(0, (int)(await owner.Get("/admin/users?q=bad" + n)).Ok()["total"]!);

        var till = await shop.OpenTill();
        var cashier = (await owner.Post("/admin/users", New("till", "Cashier", pin))).Ok();
        (await till.Http.Post("/auth/signout")).Ok();
        (await till.Http.Post("/till/signin", new { staffCode = (string)cashier["staffCode"]!, pin })).Ok();

        Assert.Null((string?)(await owner.Post("/admin/users", New("office", "Manager", password: password, keep: true))).Ok()["password"]);
        var b = shop.NewBrowser();
        (await b.Post("/auth/signin", new { userName = "office" + n, password })).Ok();
        (await b.Get("/products")).Ok();
    }

    [Fact]
    public async Task Search_boxes_treat_code_as_text()
    {
        var owner = await shop.OwnerNow();
        var before = await shop.Query<long>("SELECT count(*) FROM Products");
        foreach (var q in (string[])["' OR 1=1 --", "'; DROP TABLE Products; --", "%", "[", "_", "\" OR \"\"=\""])
        {
            var e = Uri.EscapeDataString(q);
            foreach (var path in (string[])[$"/products?q={e}", $"/stock?q={e}", $"/customers?q={e}", $"/admin/audit?q={e}", $"/rfid/tags?q={e}", $"/sales?from=2026-01-01&to=2030-01-01&q={e}"])
                (await owner.Get(path)).Ok();
        }
        Assert.Equal(before, await shop.Query<long>("SELECT count(*) FROM Products"));
        // Signs that mean "anything" to the database find only themselves.
        await shop.Product(name: "Juice 100% [fresh]_1L");
        foreach (var (q, n) in new[] { ("100%", 1), ("[fresh]", 1), ("]_1", 1), ("1%0", 0), ("[a-z]uice", 0), ("juice_100", 0) })
            Assert.Equal((q, n), (q, (await owner.Get("/products?q=" + Uri.EscapeDataString(q))).Ok()["rows"].AsArray().Count));
    }

    [Fact]
    public async Task A_spreadsheet_never_runs_what_someone_typed_as_a_name()
    {
        var t = await shop.OpenTill();
        var owner = await shop.OwnerNow();
        const string name = "=HYPERLINK(\"http://evil\",\"x\")";
        await t.Sync("sale", t.Sale([(await shop.Product(name: name), 1000, 11800, 1800)]));
        var found = false;
        var (from, to) = (shop.Clock.Now.AddDays(-30).ToString("yyyy-MM-dd"), shop.Clock.Now.AddDays(2).ToString("yyyy-MM-dd"));
        foreach (var key in (await owner.Get("/reports")).Ok().Body!.AsArray().Select(r => (string)r!["key"]!))
        {
            var r = await owner.Http.GetAsync($"/api/reports/{key}?from={from}&to={to}&format=csv");
            Assert.True(r.IsSuccessStatusCode, $"{key}: {(int)r.StatusCode}");
            var csv = await r.Content.ReadAsStringAsync();
            if (csv.Contains("HYPERLINK")) { found = true; Assert.Contains("'=HYPERLINK", csv); }
        }
        Assert.True(found, "no report showed the name, so nothing was proved");
    }

    [Fact]
    public async Task Guessing_is_slowed_down_and_a_stranger_cannot_claim_a_new_system()
    {
        var dir = Path.Combine(Path.GetTempPath(), "sma-test-" + Guid.NewGuid().ToString("N"));
        var database = new TestDatabase();
        await database.Make();
        await using (var app = Shop.Start(dir, database, new TestClock(), signInsPerMinute: 4))
        {
            var b = Shop.Browse(app);
            (await b.Post("/setup", Shop.SetupForm("WRONG-CODE", Shop.NewPassword()))).Is(401, "setup.code");
            for (var i = 0; i < 3; i++) (await b.Post("/auth/signin", new { userName = "a", password = "b" })).Is(401, "auth.failed");
            (await b.Post("/auth/signin", new { userName = "a", password = "b" })).Is(429, "slow.down");
        }
        await database.Drop();
        try { Directory.Delete(dir, true); } catch (IOException) { }
    }
}
