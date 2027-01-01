using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

public record StoreBody(string Code, string Name, string? Address, string? Phone, string? TaxNumber, string TimeZone, string? Currency, bool PricesIncludeTax, long CashRounding, string? ReceiptFooter, bool Active,
    string? Address2 = null, string? City = null, string? State = null, string? Zip = null, string? Country = null, string? Fax = null);
public record TillBody(Guid StoreId, string Name);
public record TaxBody(string Name, int RateBp, bool Active, int? Number = null);
public record UserBody(string UserName, string FullName, string? StaffCode, Guid RoleId, Guid? StoreId, bool Active, string? Phone = null);
public record RoleBody(string Name, string[] Permissions, bool RequireTwoFactor);
/// <summary>Someone new, with what they sign in with the first time. Without a password the program makes one that works once.</summary>
public record NewPersonBody(string UserName, string FullName, string? StaffCode, Guid RoleId, Guid? StoreId, bool Active, string? Phone = null, string? Pin = null, string? Password = null, bool Keep = false) : UserBody(UserName, FullName, StaffCode, RoleId, StoreId, Active, Phone);
public record ResetPin(string Pin);
public record PersonActive(bool Active);
/// <summary>A new password for someone else. Unless they may keep it, they choose their own at the next sign-in.</summary>
public record ResetPassword(string? Password = null, bool Keep = false);

public static class AdminEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        var admin = api.MapGroup("/admin");

        // ---------- stores and tills ----------

        admin.MapGet("/stores", async (Db db) => await db.Stores.AsNoTracking().OrderBy(s => s.Name).ToListAsync()).Needs(Perm.Settings, Perm.Staff, Perm.Rfid);

        admin.MapPost("/stores", async (StoreBody b, Db db, Current me, Audit audit) =>
        {
            NeedAllStores(me);
            var s = new Store();
            Fill(s, b, isNew: true);
            db.Stores.Add(s);
            db.MoneyAccounts.Add(new MoneyAccount { Name = "Cash box, " + s.Name, Kind = "cash", StoreId = s.Id });
            await audit.Write("store.added", s.Name, "", s.Id);
            return new { s.Id };
        }).Needs(Perm.Settings);

        admin.MapPut("/stores/{id:guid}", async (Guid id, StoreBody b, Db db, Current me, Audit audit) =>
        {
            me.NeedStore(id);
            var s = await db.Stores.FindAsync(id) ?? throw Refuse.NotFound("That store");
            var used = await db.Sales.AnyAsync(x => x.StoreId == id);
            // Old receipts and reports depend on these two.
            if (used && StoreCode(b.Code) != s.Code) throw new Refuse("store.code", "The store code is printed on past receipts and cannot change.");
            if (used && b.PricesIncludeTax != s.PricesIncludeTax) throw new Refuse("store.tax", "How prices include tax cannot change after the first sale.");
            var detail = s.TimeZone == b.TimeZone ? "" : $"Time zone {s.TimeZone} to {b.TimeZone}";
            Fill(s, b, isNew: false);
            await audit.Write("store.changed", s.Name, detail, s.Id);
            return Results.NoContent();
        }).Needs(Perm.Settings);

        admin.MapGet("/tills", async (Db db, Current me, SettingsStore settings, TimeProvider clock) =>
        {
            var now = clock.GetUtcNow().UtcDateTime;
            var silent = await settings.Number("till.silentHours");
            var rows = await db.Tills.AsNoTracking().Where(t => !t.Retired && (me.User!.StoreId == null || t.StoreId == me.User.StoreId)).OrderBy(t => t.StoreId).ThenBy(t => t.Number).ToListAsync();
            var open = await db.Shifts.Where(s => s.ClosedAt == null).Select(s => new { s.TillId, By = db.Users.Where(u => u.Id == s.OpenedBy).Select(u => u.FullName).FirstOrDefault() }).ToListAsync();
            var stores = await db.Stores.ToDictionaryAsync(s => s.Id, s => s.Name);
            return rows.Select(t => new
            {
                t.Id, t.Number, t.Name, t.StoreId, Store = stores[t.StoreId], Enrolled = t.TokenHash != null, Here = me.Tills.Any(x => x.Id == t.Id), t.EnrolledAt, t.LastSeenAt, t.LastSaleAt, t.LastReceiptSeq,
                OpenShift = open.FirstOrDefault(o => o.TillId == t.Id)?.By, Silent = t.TokenHash != null && (t.LastSeenAt == null || now - t.LastSeenAt > TimeSpan.FromHours(silent)),
            });
        }).Needs(Perm.Settings, Perm.Reports, Perm.Rfid);

        admin.MapPost("/tills", async (TillBody b, Db db, Current me, Audit audit, TimeProvider clock, Handhelds network) =>
        {
            me.NeedStore(b.StoreId);
            var number = (await db.Tills.Where(t => t.StoreId == b.StoreId).Select(t => (int?)t.Number).MaxAsync() ?? 0) + 1;
            var t = new Till { StoreId = b.StoreId, Number = number, Name = Common.Text(b.Name, "The till name", 60) };
            db.Tills.Add(t);
            await audit.Write("till.added", t.Name, "", t.StoreId);
            return new { t.Id, Code = NewEnrolCode(t, clock), Urls = network.Urls() };
        }).Needs(Perm.Settings);

        admin.MapPost("/tills/{id:guid}/code", async (Guid id, Db db, Current me, Audit audit, TimeProvider clock, Handhelds network) =>
        {
            var t = await FindTill(db, me, id);
            await audit.Write("till.code", t.Name, "New set-up code", t.StoreId);
            return new { Code = NewEnrolCode(t, clock), Urls = network.Urls() };
        }).Needs(Perm.Settings);

        admin.MapPost("/tills/{id:guid}/block", async (Guid id, Db db, Current me, Audit audit) =>
        {
            var t = await FindTill(db, me, id);
            t.TokenHash = null; t.EnrolCodeHash = null;
            await db.Sessions.Where(s => s.TillId == id).ExecuteDeleteAsync();
            await audit.Write("till.blocked", t.Name, "", t.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Settings);

        admin.MapPost("/tills/{id:guid}/retire", async (Guid id, Db db, Current me, Audit audit) =>
        {
            var t = await FindTill(db, me, id);
            if (await db.Shifts.AnyAsync(s => s.TillId == id && s.ClosedAt == null)) throw new Refuse("shift.open", "Close the open shift on this till first.");
            t.Retired = true; t.TokenHash = null; t.EnrolCodeHash = null;
            await db.Sessions.Where(s => s.TillId == id).ExecuteDeleteAsync();
            await audit.Write("till.retired", t.Name, "", t.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Settings);

        // ---------- tax and settings ----------

        // Tax rates, settings and roles apply to every store, so only someone who works across all of them may change them.
        admin.MapPost("/tax-rates", async (TaxBody b, Db db, Current me, Audit audit) =>
        {
            NeedAllStores(me);
            var t = new TaxRate();
            Fill(t, b);
            db.TaxRates.Add(t);
            await audit.Write("tax.added", t.Name, $"{t.RateBp / 100m:0.##}%");
            return new { t.Id };
        }).Needs(Perm.Settings);

        admin.MapPut("/tax-rates/{id:guid}", async (Guid id, TaxBody b, Db db, Current me, Audit audit) =>
        {
            NeedAllStores(me);
            var t = await db.TaxRates.FindAsync(id) ?? throw Refuse.NotFound("That tax rate");
            if (t.Active && !b.Active && await db.Products.AnyAsync(p => p.TaxRateId == id && p.Active)) throw new Refuse("tax.in.use", "Products still use this rate. Move them to another rate first.", 409);
            var before = t.RateBp;
            Fill(t, b);
            await audit.Write("tax.changed", t.Name, $"{before / 100m:0.##}% to {t.RateBp / 100m:0.##}%{(t.Active ? "" : ", off")}");
            return Results.NoContent();
        }).Needs(Perm.Settings);

        admin.MapGet("/settings", async (SettingsStore s) =>
        {
            var list = new List<object>();
            foreach (var (key, (_, label, help)) in SettingsStore.Known.Where(k => k.Value.Label != "")) list.Add(new { Key = key, Label = label, Help = help, Value = await s.Get(key) });
            return list;
        }).Needs(Perm.Settings);

        admin.MapPut("/settings", async (Dictionary<string, string> values, Db db, Current me, SettingsStore s, Audit audit, Versions versions) =>
        {
            NeedAllStores(me);
            foreach (var (key, value) in values)
            {
                if (!SettingsStore.Known.TryGetValue(key, out var known) || known.Label == "") throw new Refuse("setting.unknown", "That setting does not exist.");
                var wordy = key is "invoice.header" or "invoice.footer" or "order.header";
                var v = Common.Text(value?.Replace("\r", ""), known.Label, wordy ? 600 : 120, required: key == "business.name");
                var ok = key switch
                {
                    "stock.oversell" => v is "ask" or "allow",
                    "scale.labels" => v is "on" or "off",
                    "scale.price" => v is "99.99" or "9999",
                    var k when k.StartsWith("pay.") => v is "on" or "off",
                    "business.name" or "order.header" => true,
                    "invoice.header" => v.Count(c => c == '\n') < 7,
                    "invoice.footer" => v.Count(c => c == '\n') < 2,
                    "invoice.penalty" => SettingsStore.Percent(v) is not null,
                    "staff.cashiers" => int.TryParse(v, out var n) && n is >= 1 and <= 99_999,
                    _ => long.TryParse(v, out var n) && n is >= 0 and <= 100_000,
                };
                if (!ok) throw new Refuse("setting.value", $"\"{known.Label}\" has a value that is not allowed.");
                var before = await s.Get(key);
                if (before == v) continue;
                if (key == "staff.cashiers" && await s.Cashiers() is var there && there > int.Parse(v)) throw new Refuse("staff.cashiers", $"There are {there:N0} cashiers already. Choose {there:N0} or more, or disable some first.", 409);
                await s.Set(key, v);
                await audit.Write("setting.changed", known.Label, wordy ? "" : $"{before} to {v}");
            }
            await db.SaveChangesAsync();
            versions.BumpCatalog();
            return Results.NoContent();
        }).Needs(Perm.Settings);

        MapPeople(admin);

        // ---------- audit and backup ----------

        admin.MapGet("/audit", async (string? q, DateOnly? from, DateOnly? to, int? page, int? size, Db db, Current me) =>
        {
            q = (q ?? "").Trim();
            var like = Common.Like(q);
            var start = from?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            var end = to?.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            var store = me.User!.StoreId;
            var query = db.Audit.AsNoTracking().Where(a => (start == null || a.At >= start) && (end == null || a.At < end) && (store == null || a.StoreId == store)
                    && (q == "" || EF.Functions.Like(a.UserName, like) || EF.Functions.Like(a.Action, like) || EF.Functions.Like(a.Subject, like) || EF.Functions.Like(a.Detail, like)));
            return new { Total = await query.CountAsync(), Rows = await query.OrderByDescending(a => a.Id).Page(page, size, 100).Select(a => new { a.Id, a.At, a.UserName, a.Action, a.Subject, a.Detail, a.Ip }).ToListAsync() };
        }).Needs(Perm.Audit);

        admin.MapGet("/audit/verify", async (Db db) => { var (rows, broken) = await Audit.Verify(db); return new { Rows = rows, BrokenAt = broken }; }).Needs(Perm.Audit);

        admin.MapGet("/backups", (BackupService b) => b.List()).Needs(Perm.Backup);
        admin.MapPost("/backups", async (BackupService b, Audit audit) => { var f = await b.Make(); await audit.Write("backup.made", f.Name); return f; }).Needs(Perm.Backup).WithMetadata(new OwnTransaction());
    }

    private static void MapPeople(RouteGroupBuilder admin)
    {
        admin.MapGet("/users", async (string? q, int? page, int? size, Db db, Current me, SettingsStore settings) =>
        {
            var people = db.Users.AsNoTracking().Where(u => u.RemovedAt == null && (me.User!.StoreId == null || u.StoreId == me.User.StoreId));
            foreach (var w in Common.Words(q))
            {
                var like = Common.Like(w);
                people = people.Where(u => EF.Functions.Like(u.FullName, like) || EF.Functions.Like(u.UserName, like) || EF.Functions.Like(u.StaffCode, like) || EF.Functions.Like(u.Phone, like) || EF.Functions.Like(u.Role!.Name, like));
            }
            if (Common.Words(q) is { Length: > 0 } words)
            {
                var (start, second) = (Common.Start(q!), people);
                foreach (var word in words.Select(Common.Word)) second = second.Where(u => EF.Functions.Like(" " + u.FullName, word) || EF.Functions.Like(" " + u.Role!.Name, word));
                people = await people.Best(people.Where(u => EF.Functions.Like(u.FullName, start) || EF.Functions.Like(u.UserName, start) || EF.Functions.Like(u.StaffCode, start) || EF.Functions.Like(u.Phone, start)), second);
            }
            var rows = await people.OrderBy(u => u.FullName).ThenBy(u => u.Id).Page(page, size, 200).Select(u => new
            {
                u.Id, u.UserName, u.FullName, u.Phone, u.StaffCode, u.RoleId, Role = u.Role!.Name, u.StoreId, u.Active, u.TotpEnabled, HasPin = u.PinHash != null, HasPassword = u.PasswordHash != "", u.LastSignInAt, u.LockedUntil,
            }).ToListAsync();
            return new { Total = await people.CountAsync(), Rows = rows, Cashiers = await settings.Cashiers(), Most = await settings.Number("staff.cashiers") };
        }).Needs(Perm.Staff);

        admin.MapPost("/users", async (NewPersonBody b, Db db, Current me, Audit audit, SettingsStore settings) =>
        {
            var u = new User();
            await Fill(u, b, db, me, settings);
            db.Users.Add(u);
            var once = Give(u, b.Password, b.Keep);
            if (!string.IsNullOrEmpty(b.Pin)) { Secrets.CheckPin(b.Pin); u.PinHash = Secrets.Hash(b.Pin); }
            await audit.Write("staff.added", u.UserName, u.FullName, u.StoreId);
            return new { u.Id, u.StaffCode, Password = once }; // shown once; must be changed at first sign-in
        }).Needs(Perm.Staff);

        admin.MapPut("/users/{id:guid}", async (Guid id, UserBody b, Db db, Current me, Audit audit, SettingsStore settings) =>
        {
            var u = await FindUser(db, me, id);
            var roleBefore = u.Role!.Name;
            if (id == me.UserId && (!b.Active || b.RoleId != u.RoleId)) throw new Refuse("staff.self", "You cannot change your own role or disable yourself.");
            await Fill(u, b, db, me, settings);
            await db.SaveChangesAsync();
            await NeedAnOwner(db);
            if (!u.Active) await db.Sessions.Where(s => s.UserId == id).ExecuteDeleteAsync();
            var role = await db.Roles.Where(r => r.Id == u.RoleId).Select(r => r.Name).FirstAsync();
            await audit.Write("staff.changed", u.UserName, (role == roleBefore ? "" : $"Role {roleBefore} to {role}. ") + (u.Active ? "" : "Disabled"), u.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Staff);

        // Someone who may not sign in for now. They are signed out everywhere at once, and can be let in again.
        admin.MapPost("/users/{id:guid}/active", async (Guid id, PersonActive b, Db db, Current me, Audit audit, SettingsStore settings) =>
        {
            var u = await FindUser(db, me, id);
            if (id == me.UserId) throw new Refuse("staff.self", "You cannot disable yourself.");
            if (u.Active == b.Active) return Results.NoContent();
            if (b.Active) await NeedRoomFor(u, u.Role!, settings);
            u.Active = b.Active;
            await db.SaveChangesAsync();
            await NeedAnOwner(db);
            if (!u.Active) await db.Sessions.Where(s => s.UserId == id).ExecuteDeleteAsync();
            await audit.Write(u.Active ? "staff.enabled" : "staff.disabled", u.UserName, u.FullName, u.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Staff);

        // Someone who will not come back. Receipts, shifts and records keep their name, and a till that was offline may still send a sale of theirs, so the row stays without anything to sign in with.
        admin.MapDelete("/users/{id:guid}", async (Guid id, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            var u = await FindUser(db, me, id);
            if (id == me.UserId) throw new Refuse("staff.self", "You cannot remove yourself.");
            u.RemovedAt = clock.GetUtcNow().UtcDateTime; u.Active = false; u.Phone = "";
            u.PasswordHash = ""; u.PinHash = null; u.TotpEnabled = false; u.TotpSecret = null; u.RecoveryHashes = "";
            await db.SaveChangesAsync();
            await NeedAnOwner(db);
            await db.Sessions.Where(s => s.UserId == id).ExecuteDeleteAsync();
            await audit.Write("staff.removed", u.UserName, $"{u.FullName}, staff number {u.StaffCode}", u.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Staff);

        admin.MapPost("/users/{id:guid}/password", async (Guid id, ResetPassword? b, Db db, Current me, Audit audit) =>
        {
            var u = await FindUser(db, me, id);
            if (id == me.UserId) throw new Refuse("staff.self", "Change your own password in My account.");
            var once = Give(u, b?.Password, b?.Keep ?? false);
            u.LockedUntil = null; u.FailedCount = 0;
            await db.Sessions.Where(s => s.UserId == id).ExecuteDeleteAsync();
            await audit.Write("staff.password", u.UserName, u.MustChangePassword ? "Works once, then they choose their own" : "They can keep it", u.StoreId);
            return new { Password = once };
        }).Needs(Perm.Staff);

        admin.MapPost("/users/{id:guid}/pin", async (Guid id, ResetPin b, Db db, Current me, Audit audit) =>
        {
            var u = await FindUser(db, me, id);
            Secrets.CheckPin(b.Pin ?? "");
            u.PinHash = Secrets.Hash(b.Pin!); u.LockedUntil = null; u.FailedCount = 0;
            await db.Sessions.Where(s => s.UserId == id && s.Kind == "till").ExecuteDeleteAsync();
            await audit.Write("staff.pin", u.UserName, "New till PIN", u.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Staff);

        // For someone who lost their phone. They set up two-step sign-in again next time.
        admin.MapPost("/users/{id:guid}/2fa-reset", async (Guid id, Db db, Current me, Audit audit) =>
        {
            var u = await FindUser(db, me, id);
            if (id == me.UserId) throw new Refuse("staff.self", "Someone else must reset your two-step sign-in.");
            u.TotpEnabled = false; u.TotpSecret = null; u.RecoveryHashes = "";
            await db.Sessions.Where(s => s.UserId == id).ExecuteDeleteAsync();
            await audit.Write("staff.2fa", u.UserName, "Two-step sign-in reset", u.StoreId);
            return Results.NoContent();
        }).Needs(Perm.Staff);

        admin.MapGet("/roles", async (Db db) => new
        {
            Permissions = Perm.All.Select(p => new { p.Key, p.Label, p.Group }),
            Roles = (await db.Roles.AsNoTracking().OrderBy(r => r.Name).Select(r => new { r.Id, r.Name, r.Permissions, r.RequireTwoFactor, r.BuiltIn, People = db.Users.Count(u => u.RoleId == r.Id && u.Active) }).ToListAsync())
                .Select(r => new { r.Id, r.Name, Permissions = r.Permissions.Split(',', StringSplitOptions.RemoveEmptyEntries), r.RequireTwoFactor, r.BuiltIn, r.People }),
        }).Needs(Perm.Staff);

        admin.MapPost("/roles", async (RoleBody b, Db db, Current me, Audit audit) =>
        {
            NeedAllStores(me);
            var r = new Role();
            Fill(r, b, me);
            db.Roles.Add(r);
            await audit.Write("role.added", r.Name, r.Permissions);
            return new { r.Id };
        }).Needs(Perm.Staff);

        admin.MapPut("/roles/{id:guid}", async (Guid id, RoleBody b, Db db, Current me, Audit audit) =>
        {
            var r = await db.Roles.FindAsync(id) ?? throw Refuse.NotFound("That role");
            NeedAllStores(me);
            if (me.User!.RoleId == id) throw new Refuse("staff.self", "You cannot change your own role.");
            if (!r.PermissionSet().IsSubsetOf(me.Perms)) throw new Refuse("auth.denied", "That role can do more than yours, so you cannot change it.", 403);
            var before = r.PermissionSet();
            Fill(r, b, me);
            await db.SaveChangesAsync();
            await NeedAnOwner(db);
            var after = r.PermissionSet();
            await audit.Write("role.changed", r.Name, $"Added: {string.Join(' ', after.Except(before))}. Removed: {string.Join(' ', before.Except(after))}. Two-step: {(r.RequireTwoFactor ? "yes" : "no")}");
            return Results.NoContent();
        }).Needs(Perm.Staff);
    }

    public static string StoreCode(string? code)
    {
        var c = (code ?? "").Trim().ToUpperInvariant();
        return Regex.IsMatch(c, "^[A-Z0-9]{2,6}$") ? c : throw new Refuse("store.code", "A store code is 2 to 6 letters or digits.");
    }

    private static string NewEnrolCode(Till t, TimeProvider clock)
    {
        var code = Secrets.NewCode(8);
        t.EnrolCodeHash = Secrets.HashToken(code);
        t.EnrolCodeExpires = clock.GetUtcNow().UtcDateTime.AddMinutes(15);
        return $"{code[..4]}-{code[4..]}";
    }

    private static async Task<Till> FindTill(Db db, Current me, Guid id)
    {
        var t = await db.Tills.FindAsync(id) ?? throw Refuse.NotFound("That till");
        me.NeedStore(t.StoreId);
        return t;
    }

    /// <summary>Nobody can touch the account of someone who is allowed to do more than they are.</summary>
    private static async Task<User> FindUser(Db db, Current me, Guid id)
    {
        var u = await db.Users.Include(u => u.Role).FirstOrDefaultAsync(u => u.Id == id && u.RemovedAt == null) ?? throw Refuse.NotFound("That person");
        if (me.User!.StoreId is { } s && u.StoreId != s) throw new Refuse("store.denied", "That person does not work at your store.", 403);
        if (!u.Role!.PermissionSet().IsSubsetOf(me.Perms)) throw new Refuse("auth.denied", "That person's role can do more than yours, so you cannot change their account.", 403);
        return u;
    }

    /// <summary>Gives someone the typed password, or one made here, which is returned to be shown once.</summary>
    private static string? Give(User u, string? typed, bool keep)
    {
        var made = string.IsNullOrEmpty(typed) ? Secrets.NewCode(16) : null;
        if (made is null) Secrets.CheckPassword(typed!, u.UserName);
        u.PasswordHash = Secrets.Hash(made ?? typed!);
        u.MustChangePassword = made is not null || !keep;
        return made;
    }

    private static async Task NeedAnOwner(Db db)
    {
        var all = await db.Users.Include(u => u.Role).Where(u => u.Active && u.StoreId == null).ToListAsync();
        if (!all.Any(u => u.Role!.PermissionSet() is var p && p.Contains(Perm.Staff) && p.Contains(Perm.Settings)))
            throw new Refuse("staff.owner", "At least one active person must be able to manage staff and settings.");
    }

    private static void NeedAllStores(Current me)
    {
        if (me.User!.StoreId is not null) throw new Refuse("store.denied", "Only someone who works across all stores can do this.", 403);
    }

    private static void Fill(Store s, StoreBody b, bool isNew)
    {
        s.Code = StoreCode(b.Code); s.Name = Common.Text(b.Name, "The store name"); s.Address = Common.Text(b.Address, "The address", 200, false); s.Phone = Common.Text(b.Phone, "The phone", 30, false);
        s.Address2 = Common.Text(b.Address2 ?? s.Address2, "The address", 100, false); s.City = Common.Text(b.City ?? s.City, "The city", 40, false); s.State = Common.Text(b.State ?? s.State, "The state or province", 40, false);
        s.Zip = Common.Text(b.Zip ?? s.Zip, "The zip or postal code", 15, false); s.Country = Common.Text(b.Country ?? s.Country, "The country", 40, false); s.Fax = Common.Text(b.Fax ?? s.Fax, "The fax", 30, false);
        s.TaxNumber = Common.Text(b.TaxNumber, "The tax number", 40, false);
        StoreClock.Zone(b.TimeZone ?? "");
        s.TimeZone = b.TimeZone!; s.Currency = Common.Text(b.Currency, "The currency", 5, false) is { Length: > 0 } c ? c : "Rs"; s.PricesIncludeTax = b.PricesIncludeTax;
        if (b.CashRounding is not (1 or 50 or 100 or 500 or 1000)) throw new Refuse("store.rounding", "Choose how cash is rounded.");
        s.CashRounding = b.CashRounding; s.ReceiptFooter = Common.Text(b.ReceiptFooter, "The receipt message", 300, false); s.Active = isNew || b.Active;
    }

    private static void Fill(TaxRate t, TaxBody b)
    {
        if (b.RateBp is < 0 or > 10000) throw new Refuse("tax.rate", "The tax rate is between 0 and 100 percent.");
        t.Name = Common.Text(b.Name, "The tax name", 40); t.RateBp = b.RateBp; t.Active = b.Active;
        if (b.Number is { } n) t.Number = n is 1 or 2 ? n : throw new Refuse("tax.number", "Choose Tax 1 or Tax 2.");
    }

    private static void Fill(Role r, RoleBody b, Current me)
    {
        var wanted = (b.Permissions ?? []).Distinct().ToList();
        if (wanted.FirstOrDefault(p => !Perm.Keys.Contains(p)) is { } bad) throw new Refuse("role.permission", $"There is no permission called {bad}.");
        // Otherwise someone could hand themselves, through a colleague, rights they were never given.
        if (wanted.FirstOrDefault(p => !me.Can(p)) is not null) throw new Refuse("auth.denied", "You cannot give a role something you are not allowed to do yourself.", 403);
        r.Name = Common.Text(b.Name, "The role name", 40); r.RequireTwoFactor = b.RequireTwoFactor; r.Permissions = string.Join(',', wanted);
    }

    /// <summary>Whether there is a place left for one more cashier.</summary>
    private static async Task NeedRoomFor(User u, Role role, SettingsStore settings)
    {
        if (SettingsStore.IsCashier(role) && await settings.Number("staff.cashiers") is var most && await settings.Cashiers(u.Id) >= most)
            throw new Refuse("staff.cashiers", $"You can have {most:N0} {(most == 1 ? "cashier" : "cashiers")}, and all places are taken. Raise the number in Admin, Settings, or disable someone who left.", 409);
    }

    private static async Task Fill(User u, UserBody b, Db db, Current me, SettingsStore settings)
    {
        var name = Common.Text(b.UserName, "The user name", 40).ToLowerInvariant();
        if (!Regex.IsMatch(name, "^[a-z0-9._-]{3,40}$")) throw new Refuse("staff.name", "A user name is 3 to 40 letters, digits, dots or dashes.");
        var role = await db.Roles.AsNoTracking().FirstOrDefaultAsync(r => r.Id == b.RoleId) ?? throw new Refuse("staff.role", "Choose a role.");
        if (!role.PermissionSet().IsSubsetOf(me.Perms)) throw new Refuse("auth.denied", "You cannot give someone a role that can do more than yours.", 403);
        if (b.StoreId is { } s) { me.NeedStore(s); if (!await db.Stores.AnyAsync(x => x.Id == s)) throw Refuse.NotFound("That store"); }
        else NeedAllStores(me);
        // Only someone who becomes a cashier now can go over the limit. Those who are one already can still get a new phone number.
        if (b.Active && !(u.Active && u.Role is { } was && SettingsStore.IsCashier(was))) await NeedRoomFor(u, role, settings);
        u.UserName = name; u.FullName = Common.Text(b.FullName, "The name"); u.RoleId = role.Id; u.StoreId = b.StoreId; u.Active = b.Active;
        if (b.Phone is not null) u.Phone = Common.Text(b.Phone, "The phone number", 40, false);
        var code = Common.Text(b.StaffCode, "The staff number", 8, false);
        if (code != "" && !code.All(char.IsAsciiDigit)) throw new Refuse("staff.code", "A staff number has digits only.");
        if (code != "") u.StaffCode = code;
        else if (u.StaffCode == "")
        {
            var used = (await db.Users.Select(x => x.StaffCode).ToListAsync()).ToHashSet();
            u.StaffCode = Enumerable.Range(101, 100_000).Select(n => n.ToString()).First(n => !used.Contains(n));
        }
    }
}
