using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;

namespace SmaRetail.Security;

/// <summary>An expected "no". Shown to the person as a plain message with a stable code.</summary>
public sealed class Refuse(string code, string message, int status = 400) : Exception(message)
{
    public string Code { get; } = code;
    public int Status { get; } = status;

    public static Refuse NotFound(string what) => new("not.found", $"{what} was not found.", 404);
}

public static class Perm
{
    public const string Sell = "sell", Discount = "discount", Price = "price", Return = "return", Void = "void",
        Oversell = "oversell", Drawer = "drawer",
        Products = "products", Stock = "stock", Purchasing = "purchasing", Customers = "customers",
        Rfid = "rfid", Money = "money", Reports = "reports", Cost = "cost", Review = "review",
        Staff = "staff", Settings = "settings", Audit = "audit", Backup = "backup";

    public static readonly (string Key, string Label, string Group)[] All =
    [
        (Sell, "Sell and take payment", "Till"),
        (Discount, "Give a discount", "Till"),
        (Price, "Change a price at the till", "Till"),
        (Return, "Take returns", "Till"),
        (Void, "Void a sale", "Till"),
        (Oversell, "Sell without enough stock, or past the expiry date", "Till"),
        (Drawer, "Put cash in or take cash out of the drawer", "Till"),
        (Products, "Edit products, prices and offers", "Office"),
        (Stock, "Adjust, count and transfer stock", "Office"),
        (Purchasing, "Suppliers, orders and receiving", "Office"),
        (Customers, "Edit customers and credit limits", "Office"),
        (Rfid, "Manage RFID tags and readers", "Office"),
        (Money, "Expenses and payments", "Office"),
        (Reports, "See sales and stock reports", "Office"),
        (Cost, "See costs and profit", "Office"),
        (Review, "Review flagged sales", "Office"),
        (Staff, "Manage staff and roles", "Admin"),
        (Settings, "Change stores, tills, tax and settings", "Admin"),
        (Audit, "Read the audit log", "Admin"),
        (Backup, "Make and check backups", "Admin"),
    ];

    public static readonly HashSet<string> Keys = [.. All.Select(p => p.Key)];

    /// <summary>The till asks a supervisor for these when the cashier does not have them.</summary>
    public static readonly HashSet<string> Approvable = [Discount, Price, Return, Void, Oversell, Drawer];
}

public enum AccessKind { Open, SignedIn, Office, Till, TillStaff, Reader }

/// <summary>Who may call an endpoint. An /api endpoint without one of these is refused.</summary>
public sealed record AccessRule(AccessKind Kind, string[] AnyOf);

public static class AccessExtensions
{
    private static TBuilder Rule<TBuilder>(this TBuilder b, AccessKind k, params string[] anyOf) where TBuilder : IEndpointConventionBuilder =>
        b.WithMetadata(new AccessRule(k, anyOf));

    /// <summary>No sign-in needed.</summary>
    public static TBuilder Open<TBuilder>(this TBuilder b) where TBuilder : IEndpointConventionBuilder => b.Rule(AccessKind.Open);
    /// <summary>Any signed-in person, even one who still has to finish setting up their account.</summary>
    public static TBuilder AnySignedIn<TBuilder>(this TBuilder b) where TBuilder : IEndpointConventionBuilder => b.Rule(AccessKind.SignedIn);
    /// <summary>Signed in to the office with a password, holding at least one of these permissions.</summary>
    public static TBuilder Needs<TBuilder>(this TBuilder b, params string[] anyOf) where TBuilder : IEndpointConventionBuilder => b.Rule(AccessKind.Office, anyOf);
    /// <summary>An enrolled till, with or without a cashier signed in.</summary>
    public static TBuilder TillDevice<TBuilder>(this TBuilder b) where TBuilder : IEndpointConventionBuilder => b.Rule(AccessKind.Till);
    /// <summary>An enrolled till with a cashier signed in.</summary>
    public static TBuilder TillStaff<TBuilder>(this TBuilder b) where TBuilder : IEndpointConventionBuilder => b.Rule(AccessKind.TillStaff);
    /// <summary>An RFID reader with its own key.</summary>
    public static TBuilder ReaderKey<TBuilder>(this TBuilder b) where TBuilder : IEndpointConventionBuilder => b.Rule(AccessKind.Reader);
}

/// <summary>Who is making this request.</summary>
public sealed class Current(IHttpContextAccessor http)
{
    public User? User { get; set; }
    public Session? Session { get; set; }
    /// <summary>The till this request is for.</summary>
    public Till? Till { get; set; }
    /// <summary>Every till this browser holds a key for. A till on its own computer has one; a browser that opens several has more.</summary>
    public List<Till> Tills { get; set; } = [];
    public RfidReader? Reader { get; set; }
    public HashSet<string> Perms { get; set; } = [];

    public string Ip => http.HttpContext?.Connection.RemoteIpAddress?.ToString() ?? "";
    public Guid UserId => User?.Id ?? throw new Refuse("auth.required", "Please sign in.", 401);
    public Guid TillId => Till?.Id ?? throw new Refuse("till.unknown", "This device is not set up as a till.", 401);
    public bool Can(string perm) => Perms.Contains(perm);

    public void Need(string perm)
    {
        if (!Can(perm)) throw new Refuse("auth.denied", "Your role does not allow this.", 403);
    }

    public bool SeesStore(Guid storeId) => User is { StoreId: null } || User?.StoreId == storeId;

    /// <summary>People tied to one store cannot see or change another store's records.</summary>
    public void NeedStore(Guid storeId)
    {
        if (!SeesStore(storeId)) throw new Refuse("store.denied", "You do not have access to that store.", 403);
    }

    /// <summary>The store filter to use in a query: the person's own store, or the one asked for, or null for all.</summary>
    public Guid? StoreFilter(Guid? asked)
    {
        if (asked is { } s) { NeedStore(s); return s; }
        return User?.StoreId;
    }
}

/// <summary>Works out who is calling, then enforces the endpoint's access rule. Denies by default.</summary>
public sealed class AccessMiddleware(RequestDelegate next, TimeProvider clock)
{
    public const string RequestHeader = "X-SMA-Request";

    public async Task Invoke(HttpContext ctx, Db db, Current me)
    {
        if (!ctx.Request.Path.StartsWithSegments("/api")) { await next(ctx); return; }
        ctx.Response.Headers.CacheControl = "no-store";

        var endpoint = ctx.GetEndpoint();
        if (endpoint is null) throw Refuse.NotFound("That address");
        var rule = endpoint.Metadata.GetMetadata<AccessRule>()
            ?? throw new Refuse("auth.denied", "This address is not open to anyone.", 403);

        var now = clock.GetUtcNow().UtcDateTime;

        if (rule.Kind == AccessKind.Reader)
        {
            var key = ctx.Request.Headers["X-Reader-Key"].ToString();
            var hash = Secrets.HashToken(key);
            me.Reader = key.Length < 20 ? null : await db.RfidReaders.FirstOrDefaultAsync(r => r.KeyHash == hash && r.Active);
            if (me.Reader is null) throw new Refuse("reader.unknown", "This RFID reader key is not valid.", 401);
            await next(ctx);
            return;
        }

        // A web page on another site cannot set this header, so it cannot act with someone's cookie.
        if (!HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method))
        {
            var origin = ctx.Request.Headers.Origin.ToString();
            var sameOrigin = origin == "" || (Uri.TryCreate(origin, UriKind.Absolute, out var o) && o.Authority == ctx.Request.Host.Value);
            if (ctx.Request.Headers[RequestHeader] != "1" || !sameOrigin)
                throw new Refuse("request.blocked", "This request did not come from SMA Retail.", 403);
        }

        await Identify(ctx, db, me, now);

        if (rule.Kind is AccessKind.Till or AccessKind.TillStaff && me.Till is null)
            throw new Refuse("till.unknown", "This device is not set up as a till.", 401);

        if (rule.Kind is AccessKind.SignedIn or AccessKind.Office or AccessKind.TillStaff && me.User is null)
            throw new Refuse("auth.required", "Please sign in.", 401);

        if (rule.Kind == AccessKind.TillStaff)
        {
            if (me.Session!.Kind != "till" || me.Session.TillId != me.Till!.Id)
                throw new Refuse("auth.required", "Please sign in at the till with your PIN.", 401);
            me.NeedStore(me.Till.StoreId);
            me.Need(Perm.Sell);
        }

        if (rule.Kind == AccessKind.Office)
        {
            // A PIN is good enough to sell, never to open the office.
            if (me.Session!.Kind != "office") throw new Refuse("auth.password", "Please sign in with your password.", 401);
            if (me.User!.MustChangePassword) throw new Refuse("password.change", "Choose a new password first.", 403);
            if (me.User.Role!.RequireTwoFactor && !me.User.TotpEnabled)
                throw new Refuse("2fa.setup", "Your role needs two-step sign-in. Set it up first.", 403);
            if (rule.AnyOf.Length > 0 && !rule.AnyOf.Any(me.Can))
                throw new Refuse("auth.denied", "Your role does not allow this.", 403);
        }

        await next(ctx);
    }

    private static async Task Identify(HttpContext ctx, Db db, Current me, DateTime now)
    {
        var keys = TillKeys.Read(ctx).Select(Secrets.HashToken).ToList();
        if (keys.Count > 0)
        {
            var held = await db.Tills.Where(t => t.TokenHash != null && keys.Contains(t.TokenHash) && !t.Retired).ToListAsync();
            me.Tills = [.. held.OrderBy(t => keys.IndexOf(t.TokenHash!))];
            // The page says which of them it is. Naming one that this browser has no key for gets nothing.
            var asked = ctx.Request.Headers[TillKeys.Header].ToString();
            if (asked == "") asked = ctx.Request.Query["asTill"].ToString();
            me.Till = asked == "" ? me.Tills.FirstOrDefault() : Guid.TryParse(asked, out var id) ? me.Tills.FirstOrDefault(t => t.Id == id) : null;
        }
        if (Cookies.Read(ctx, Cookies.Session) is not { } token) return;
        var sHash = Secrets.HashToken(token);
        var s = await db.Sessions.FirstOrDefaultAsync(x => x.TokenHash == sHash);
        if (s is null) return;
        var idle = s.Kind == "office" ? TimeSpan.FromMinutes(30) : TimeSpan.FromHours(4);
        if (s.ExpiresAt <= now || s.LastUsedAt + idle <= now) return;
        var user = await db.Users.Include(u => u.Role).FirstOrDefaultAsync(u => u.Id == s.UserId && u.Active);
        if (user is null) return;
        me.Session = s;
        me.User = user;
        me.Perms = user.Role!.PermissionSet();
        // What an open page asks by itself is not someone at work. Without this, a forgotten screen would stay signed in for ever.
        if (ctx.Request.Headers["X-SMA-Auto"] != "1" && now - s.LastUsedAt > TimeSpan.FromMinutes(1))
            await db.Sessions.Where(x => x.Id == s.Id).ExecuteUpdateAsync(u => u.SetProperty(x => x.LastUsedAt, now));
    }
}

/// <summary>
/// The keys that let a browser act as a till. One cookie holds one for each till, so one computer can open several
/// without mixing them. Each till still has only one key at a time: a new one stops the device that held the last.
/// </summary>
public static class TillKeys
{
    public const string Header = "X-SMA-Till";
    private const int Most = 24; // well under the size a browser allows for a cookie

    public static string[] Read(HttpContext c) => [.. (Cookies.Read(c, Cookies.Till) ?? "").Split('.', StringSplitOptions.RemoveEmptyEntries).Take(Most)];

    /// <summary>The keys in this browser that still work, leaving out those for the tills named.</summary>
    public static List<string> Kept(HttpContext c, Current me, params Guid[] except) =>
        [.. Read(c).Where(k => { var hash = Secrets.HashToken(k); return me.Tills.Any(t => t.TokenHash == hash && !except.Contains(t.Id)); })];

    public static string Make(Till t, DateTime now)
    {
        var key = Secrets.NewToken();
        t.TokenHash = Secrets.HashToken(key);
        t.EnrolCodeHash = null; t.EnrolCodeExpires = null; t.EnrolledAt = now; t.LastSeenAt = now;
        return key;
    }

    public static void Write(HttpContext c, IEnumerable<string> keys) => Cookies.Write(c, Cookies.Till, string.Join('.', keys.Take(Most)), TimeSpan.FromDays(390));
}

public static class Cookies
{
    public const string Session = "sma_session", Till = "sma_till";

    // The __Host- prefix stops another site on the same domain from planting a cookie. It needs HTTPS.
    private static string Name(HttpContext c, string name) => c.Request.IsHttps ? "__Host-" + name : name;

    public static string? Read(HttpContext c, string name) => c.Request.Cookies[Name(c, name)];

    public static void Write(HttpContext c, string name, string value, TimeSpan? life = null) =>
        c.Response.Cookies.Append(Name(c, name), value, new CookieOptions
        {
            HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict, Path = "/", IsEssential = true, MaxAge = life,
        });

    public static void Clear(HttpContext c, string name) =>
        c.Response.Cookies.Delete(Name(c, name), new CookieOptions { HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict, Path = "/" });
}
