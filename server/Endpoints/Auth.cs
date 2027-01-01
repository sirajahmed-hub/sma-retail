using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

public record SignInBody(string UserName, string Password, string? Code);
public record PasswordBody(string Current, string Next);
public record CodeBody(string Code);
public record PasswordOnly(string Password);
public record ProfileBody(string FullName, string? Phone);
public record PinBody(string Pin, string Password);
public record SetupBody(string Code, string Business, string StoreName, string StoreCode, string TimeZone, string TaxName, int TaxBp, bool PricesIncludeTax, string FullName, string UserName, string Password);

public static class AuthEndpoints
{
    private static readonly HashSet<string> TillOnly = [Perm.Sell, .. Perm.Approvable];

    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/state", async (Db db, Current me, SettingsStore settings) => new
        {
            SetupNeeded = !await db.Users.AnyAsync(),
            Business = await settings.Get("business.name"),
            Demo = await settings.Get("demo") == "on",
            Till = me.Till is { } t ? new { t.Id, t.Name } : null,
            Tills = me.Tills.Count,
            // Being signed in at one till is not being signed in at another one in the same browser.
            User = me.User is { } u && (me.Session!.Kind != "till" || me.Session.TillId == me.Till?.Id) ? await Describe(db, me, u) : null,
        }).Open();

        api.MapPost("/setup", async (SetupBody b, Db db, Audit audit, SettingsStore settings, SetupCode code) =>
        {
            if (await db.Users.AnyAsync()) throw new Refuse("setup.done", "This system is already set up.", 409);
            if (!code.Matches(b.Code)) throw new Refuse("setup.code", "That setup code is not right. It is shown in the server window and in the file setup-code.txt.", 401);
            var userName = Common.Text(b.UserName, "The user name", 40).ToLowerInvariant();
            Secrets.CheckPassword(b.Password ?? "", userName);
            StoreClock.Zone(b.TimeZone ?? "");
            if (b.TaxBp is < 0 or > 10000) throw new Refuse("tax.rate", "The tax rate is between 0 and 100 percent.");
            var store = new Store { Code = AdminEndpoints.StoreCode(b.StoreCode), Name = Common.Text(b.StoreName, "The store name"), TimeZone = b.TimeZone!, PricesIncludeTax = b.PricesIncludeTax };
            db.Stores.Add(store);
            if (b.TaxBp > 0) db.TaxRates.Add(new TaxRate { Name = Common.Text(b.TaxName, "The tax name", 40), RateBp = b.TaxBp });
            db.TaxRates.Add(new TaxRate { Name = "No tax", RateBp = 0 });
            db.MoneyAccounts.Add(new MoneyAccount { Name = "Cash box, " + store.Name, Kind = "cash", StoreId = store.Id });
            var roles = Seed.BuiltInRoles(ownerNeedsTwoFactor: true);
            db.Roles.AddRange(roles);
            var owner = new User { UserName = userName, FullName = Common.Text(b.FullName, "Your name"), PasswordHash = Secrets.Hash(b.Password!), StaffCode = "100", RoleId = roles[0].Id };
            db.Users.Add(owner);
            await settings.Set("business.name", Common.Text(b.Business, "The business name"));
            await db.SaveChangesAsync();
            await audit.Write("setup", store.Name, "System set up", store.Id, owner);
            code.Finish();
            return Results.NoContent();
        }).Open().RequireRateLimiting("signin");

        var auth = api.MapGroup("/auth");

        auth.MapPost("/signin", async (SignInBody b, HttpContext ctx, Db db, SignInService signIn) =>
        {
            var name = (b.UserName ?? "").Trim().ToLowerInvariant();
            var user = await db.Users.Include(u => u.Role).FirstOrDefaultAsync(u => u.UserName == name && u.RemovedAt == null);
            user = await signIn.Check(user, b.Password ?? "", u => u.PasswordHash, "Password");
            if (user.Role!.PermissionSet().IsSubsetOf(TillOnly))
                throw new Refuse("auth.tillonly", "Your account is for the till. Sign in there with your PIN.", 403);
            if (user.TotpEnabled)
            {
                if (string.IsNullOrWhiteSpace(b.Code)) return Results.Ok(new { NeedCode = true });
                if (!await signIn.CheckSecondStep(user, b.Code))
                {
                    await signIn.Fail(user, "Two-step code");
                    throw new Refuse("auth.code", "That code is not right, or was already used.", 401);
                }
            }
            await signIn.Start(ctx, user, "office", null);
            return Results.Ok(new { NeedCode = false });
        }).Open().RequireRateLimiting("signin").WithMetadata(new OwnTransaction());

        auth.MapPost("/signout", async (HttpContext ctx, Db db, Current me) =>
        {
            if (me.Session is { } s) await db.Sessions.Where(x => x.Id == s.Id).ExecuteDeleteAsync();
            Cookies.Clear(ctx, Cookies.Session);
            return Results.NoContent();
        }).Open();

        auth.MapPost("/password", async (PasswordBody b, Db db, Current me, SignInService signIn, Audit audit) =>
        {
            var u = me.User!;
            await signIn.Check(u, b.Current ?? "", x => x.PasswordHash, "Password change");
            Secrets.CheckPassword(b.Next ?? "", u.UserName);
            if (b.Next == b.Current) throw new Refuse("password.same", "Choose a password you are not already using.");
            u.PasswordHash = Secrets.Hash(b.Next!);
            u.MustChangePassword = false;
            await db.SaveChangesAsync();
            await signIn.EndOthers(u.Id, me.Session!.Id);
            await audit.Write("password.changed", u.UserName);
            return Results.NoContent();
        }).AnySignedIn().RequireRateLimiting("signin").WithMetadata(new OwnTransaction());

        // A person keeps their own name and phone right. The user name, staff number, role and store stay with whoever manages staff.
        auth.MapPut("/profile", async (ProfileBody b, Db db, Current me, Audit audit) =>
        {
            var u = me.User!;
            var name = string.Join(' ', Common.Text(b.FullName, "Your name").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
            var phone = Common.Text(b.Phone, "The phone number", 40, false);
            // Names are on receipts and in the records, so nobody may take a colleague's, not even with invisible characters in it.
            static string Plain(string n) => string.Concat(n.Where(c => !char.IsControl(c) && char.GetUnicodeCategory(c) != System.Globalization.UnicodeCategory.Format && !char.IsWhiteSpace(c))).ToUpperInvariant();
            if (Plain(name) == "") throw new Refuse("field.required", "Your name is needed.");
            if (name != u.FullName && (await db.Users.Where(x => x.Id != u.Id).Select(x => x.FullName).ToListAsync()).Any(n => Plain(n) == Plain(name)))
                throw new Refuse("staff.samename", "Someone else here already has that name. Add a middle name or an initial.", 409);
            string[] what = [.. name != u.FullName ? [$"Name {u.FullName} to {name}"] : Array.Empty<string>(), .. phone != u.Phone ? ["Phone number"] : Array.Empty<string>()];
            u.FullName = name; u.Phone = phone;
            if (what.Length > 0) await audit.Write("profile.changed", u.UserName, string.Join(". ", what), u.StoreId);
            return new { u.FullName, u.Phone };
        }).AnySignedIn();

        auth.MapPost("/pin", async (PinBody b, Db db, Current me, SignInService signIn, Audit audit) =>
        {
            await signIn.Check(me.User!, b.Password ?? "", x => x.PasswordHash, "PIN change");
            Secrets.CheckPin(b.Pin ?? "");
            me.User!.PinHash = Secrets.Hash(b.Pin!);
            await db.SaveChangesAsync();
            await audit.Write("pin.changed", me.User.UserName);
            return Results.NoContent();
        }).AnySignedIn().RequireRateLimiting("signin").WithMetadata(new OwnTransaction());

        auth.MapPost("/2fa/start", async (PasswordOnly b, Db db, Current me, SignInService signIn) =>
        {
            var u = await signIn.Check(me.User!, b.Password ?? "", x => x.PasswordHash, "Two-step setup");
            if (u.TotpEnabled) throw new Refuse("2fa.on", "Two-step sign-in is already on.");
            var secret = Totp.NewSecret();
            u.TotpSecret = signIn.Seal(secret);
            await db.SaveChangesAsync();
            return Results.Ok(new { Secret = secret, Link = $"otpauth://totp/SMA%20Retail%20V2:{Uri.EscapeDataString(u.UserName)}?secret={secret}&issuer=SMA%20Retail%20V2" });
        }).AnySignedIn().RequireRateLimiting("signin").WithMetadata(new OwnTransaction());

        auth.MapPost("/2fa/finish", async (CodeBody b, Current me, SignInService signIn, Audit audit, TimeProvider clock) =>
        {
            var u = me.User!;
            if (u.TotpEnabled || u.TotpSecret is null) throw new Refuse("2fa.start", "Start the two-step setup again.");
            if (Totp.Match(signIn.Unseal(u.TotpSecret), (b.Code ?? "").Trim(), clock.GetUtcNow().UtcDateTime, u.TotpLastStep) is not { } step)
                throw new Refuse("auth.code", "That code is not right. Check the time on your phone.");
            var codes = Enumerable.Range(0, 8).Select(_ => Secrets.NewCode(10)).ToList();
            u.TotpEnabled = true; u.TotpLastStep = step;
            u.RecoveryHashes = string.Join(',', codes.Select(Secrets.HashToken));
            await signIn.EndOthers(u.Id, me.Session!.Id);
            await audit.Write("2fa.on", u.UserName);
            return Results.Ok(new { RecoveryCodes = codes });
        }).AnySignedIn().RequireRateLimiting("signin");

        auth.MapPost("/2fa/off", async (PasswordOnly b, Db db, Current me, SignInService signIn, Audit audit) =>
        {
            var u = await signIn.Check(me.User!, b.Password ?? "", x => x.PasswordHash, "Two-step off");
            if (u.Role!.RequireTwoFactor) throw new Refuse("2fa.required", "Your role needs two-step sign-in.");
            u.TotpEnabled = false; u.TotpSecret = null; u.RecoveryHashes = "";
            await db.SaveChangesAsync();
            await audit.Write("2fa.off", u.UserName);
            return Results.NoContent();
        }).Needs().RequireRateLimiting("signin").WithMetadata(new OwnTransaction());
    }

    private static async Task<object> Describe(Db db, Current me, User u) => new
    {
        u.Id, u.UserName, u.FullName, Role = u.Role!.Name, me.Perms, me.Session!.Kind, u.TotpEnabled, HasPin = u.PinHash != null, u.StaffCode, u.StoreId, u.Phone,
        Next = u.MustChangePassword ? "password" : u.Role.RequireTwoFactor && !u.TotpEnabled ? "2fa" : null,
        Stores = await db.Stores.Where(s => s.Active && (u.StoreId == null || s.Id == u.StoreId)).OrderBy(s => s.Name)
            .Select(s => new { s.Id, s.Code, s.Name, s.TimeZone, s.Currency, s.PricesIncludeTax }).ToListAsync(),
    };
}
