using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;

namespace SmaRetail.Services;

/// <summary>
/// Who did what. Each row carries a hash of itself and the row before it, so a row that was
/// edited or removed behind the program's back shows up in Verify.
/// </summary>
public sealed class Audit(Db db, Current me, TimeProvider clock)
{
    private string? _last;

    /// <summary>Call after a rollback: the row this chain was building on is gone.</summary>
    public void Forget() => _last = null;

    public async Task Write(string action, string subject, string detail = "", Guid? storeId = null, User? by = null)
    {
        by ??= me.User;
        // On its own, such as a wrong password, it takes a turn like any other change: two rows must never build on the same one.
        await using var own = db.Database.CurrentTransaction is null ? await db.BeginWrite() : null;
        if (own is not null) _last = null;
        _last ??= await db.Audit.OrderByDescending(a => a.Id).Select(a => a.Hash).FirstOrDefaultAsync() ?? "";
        var row = new AuditEntry
        {
            At = Trim(clock.GetUtcNow().UtcDateTime), UserId = by?.Id, UserName = by?.UserName ?? "system", StoreId = storeId,
            Action = action, Subject = subject, Detail = detail, Ip = me.Ip,
        };
        row.Hash = _last = HashOf(row, _last);
        db.Audit.Add(row);
        // Saved one at a time so the order of ids matches the order of the hash chain.
        await db.SaveChangesAsync();
        if (own is null) return;
        await own.CommitAsync();
        db.Announce();
    }

    private static DateTime Trim(DateTime t) => new(t.Ticks - t.Ticks % TimeSpan.TicksPerMillisecond, DateTimeKind.Utc);

    private static string HashOf(AuditEntry a, string previous) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
        string.Join('\u001f', previous, a.At.ToString("yyyy-MM-ddTHH:mm:ss.fff"), a.UserId, a.UserName, a.StoreId, a.Action, a.Subject, a.Detail, a.Ip))));

    /// <summary>Returns the id of the first row that does not fit the chain, or null when all is well.</summary>
    public static async Task<(long Rows, long? BrokenAt)> Verify(Db db)
    {
        var previous = "";
        long rows = 0;
        await foreach (var a in db.Audit.AsNoTracking().OrderBy(a => a.Id).AsAsyncEnumerable())
        {
            rows++;
            if (HashOf(a, previous) != a.Hash) return (rows, a.Id);
            previous = a.Hash;
        }
        return (rows, null);
    }
}

public static class Money
{
    public static string Show(long paisa) => (paisa / 100m).ToString("#,##0.00", System.Globalization.CultureInfo.InvariantCulture);
    public static string ShowQty(long q) => (q / 1000m).ToString("#,##0.###", System.Globalization.CultureInfo.InvariantCulture);
}

/// <summary>A store's own clock. A sale at 00:30 in Lahore belongs to that day in Lahore.</summary>
public static class StoreClock
{
    public static TimeZoneInfo Zone(string id) =>
        TimeZoneInfo.TryFindSystemTimeZoneById(id, out var z) ? z
            : throw new Refuse("store.timezone", "This store has no valid time zone. Set it in Admin, Stores.");

    public static DateOnly DateAt(this Store s, DateTime utc) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), Zone(s.TimeZone)));

    public static string TimeAt(this Store s, DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), Zone(s.TimeZone)).ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture);

    public static int HourAt(this Store s, DateTime utc) =>
        TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), Zone(s.TimeZone)).Hour;
}

public sealed class SettingsStore(Db db)
{
    public static readonly Dictionary<string, (string Default, string Label, string Help)> Known = new()
    {
        ["loyalty.pointsPer100"] = ("1", "Points earned for each Rs 100 spent", "0 turns points off."),
        ["loyalty.pointValue"] = ("100", "Value of one point, in paisa", "100 means one point is worth Rs 1."),
        ["scale.labels"] = ("on", "Scale labels with the price in the barcode", "on: a 12-digit barcode that starts with 2 is read as an item sold by weight and its price."),
        ["scale.price"] = ("99.99", "How the price is written in a scale label", "99.99: the last two digits are paisa, as in Retail Plus. 9999: whole rupees."),
        ["stock.oversell"] = ("ask", "When there is not enough stock", "ask: a supervisor must approve. allow: sell and show it in reports."),
        ["stock.low"] = ("10", "Low: tell the admin when fewer than this many are left", "For every item at each store. An item with its own reorder level is also low at that level."),
        ["stock.critical"] = ("3", "Critical: when fewer than this many are left", ""),
        ["stock.high"] = ("500", "High: when there are more than this many", "0 turns this one off."),
        ["staff.cashiers"] = ("99999", "Most cashiers you can have", "From 1 to 99999. A cashier is anyone who can sell at a till but has no office work. People who are switched off do not count."),
        ["till.offlineHours"] = ("72", "Hours a cashier can sign in without a connection", "Counted from their last sign-in with a connection."),
        ["till.silentHours"] = ("12", "Warn when a till has not been in touch for this many hours", ""),
        ["pay.card"] = ("on", "Accept card", "on or off"),
        ["pay.cheque"] = ("off", "Accept cheques", "on or off"),
        ["pay.wallet"] = ("on", "Accept mobile wallet", "on or off"),
        ["pay.account"] = ("on", "Accept customer credit", "on or off"),
        ["invoice.penalty"] = ("0", "Late charge on unpaid invoices, percent a month", "0 means no late charge. 1.5 is one and a half percent."),
        ["invoice.grace"] = ("30", "Days before an invoice is late", "A late charge is offered only after this many days."),
        ["invoice.header"] = ("", "Text at the top of invoices", "Up to seven lines. The first line is printed larger. Empty: the business and store details."),
        ["invoice.footer"] = ("", "Text at the bottom of invoices", "Up to two lines, such as how to pay."),
        ["order.header"] = ("", "Text at the top of purchase orders", "Delivery instructions or conditions for suppliers."),
        ["backup.keep"] = ("14", "Daily backups to keep", ""),
        ["business.name"] = ("", "Business name", "Shown on receipts and the sign-in screen."),
        ["demo"] = ("", "", ""),
    };

    /// <summary>"1.5" is 150. Null when it is not a percentage.</summary>
    public static int? Percent(string text) => decimal.TryParse(text, System.Globalization.NumberStyles.AllowDecimalPoint, System.Globalization.CultureInfo.InvariantCulture, out var d) && d is >= 0 and <= 100 && d * 100 == Math.Floor(d * 100) ? (int)(d * 100) : null;
    public static int PercentBp(string text) => Percent(text) ?? 0;

    private Dictionary<string, string>? _cache;

    public async Task<string> Get(string key)
    {
        _cache ??= await db.Settings.AsNoTracking().ToDictionaryAsync(s => s.Key, s => s.Value);
        return _cache.TryGetValue(key, out var v) ? v : Known[key].Default;
    }

    public async Task<long> Number(string key) => long.TryParse(await Get(key), out var n) ? n : long.Parse(Known[key].Default);

    /// <summary>The roles that make someone a cashier: they sell, and do nothing in the office.</summary>
    public static bool IsCashier(Role role) => role.PermissionSet() is var p && p.Contains(Perm.Sell) && p.IsSubsetOf(AtTill);
    private static readonly HashSet<string> AtTill = [.. Perm.All.Where(p => p.Group == "Till").Select(p => p.Key)];

    /// <summary>How many cashiers can sign in now, not counting this person.</summary>
    public async Task<int> Cashiers(Guid? but = null)
    {
        var roles = (await db.Roles.AsNoTracking().ToListAsync()).Where(IsCashier).Select(r => r.Id).ToList();
        return await db.Users.CountAsync(u => u.Active && u.Id != but && roles.Contains(u.RoleId));
    }

    public async Task<Limits> Limits() => new(await Number("stock.critical") * 1000, await Number("stock.low") * 1000, await Number("stock.high") * 1000);

    public async Task Set(string key, string value)
    {
        if (!Known.ContainsKey(key)) throw new Refuse("setting.unknown", "That setting does not exist.");
        var row = await db.Settings.FindAsync(key);
        if (row is null) db.Settings.Add(new Setting { Key = key, Value = value });
        else row.Value = value;
        _cache = null;
    }
}
