using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Services;

namespace SmaRetail.Security;

/// <summary>Checks passwords, PINs and codes, with the same lock-out for all of them.</summary>
public sealed class SignInService(Db db, Audit audit, TimeProvider clock, IDataProtectionProvider protection, Current me)
{
    public const int MaxFailures = 5;
    public static readonly TimeSpan LockFor = TimeSpan.FromMinutes(15);
    private DateTime Now => clock.GetUtcNow().UtcDateTime;
    private IDataProtector Protector => protection.CreateProtector("totp");

    public string Seal(string secret) => Protector.Protect(secret);
    public string Unseal(string sealedSecret) => Protector.Unprotect(sealedSecret);

    /// <summary>The same answer for a wrong name, a wrong password and a locked account, so nothing is given away.</summary>
    public async Task<User> Check(User? user, string secret, Func<User, string?> stored, string how)
    {
        var ok = Secrets.Verify(secret, user is null ? null : stored(user));
        var locked = user?.LockedUntil > Now;
        if (user is null || !user.Active || locked || !ok)
        {
            if (user is not null && !locked && !ok) await Fail(user, how);
            throw new Refuse("auth.failed", $"That did not match. After {MaxFailures} wrong tries an account is locked for {LockFor.TotalMinutes:0} minutes.", 401);
        }
        return user;
    }

    public async Task Fail(User user, string how)
    {
        user.FailedCount++;
        if (user.FailedCount >= MaxFailures)
        {
            user.FailedCount = 0;
            user.LockedUntil = Now + LockFor;
            await audit.Write("signin.locked", user.UserName, how, user.StoreId, user);
        }
        else await audit.Write("signin.failed", user.UserName, how, user.StoreId, user);
        await db.SaveChangesAsync();
    }

    public async Task<bool> CheckSecondStep(User user, string code)
    {
        code = code.Trim().Replace(" ", "").ToUpperInvariant();
        // After a move to another computer the old seal cannot be opened. The recovery codes must still work then.
        string? secret = null;
        try { secret = Unseal(user.TotpSecret!); } catch (System.Security.Cryptography.CryptographicException) { }
        if (secret is not null && Totp.Match(secret, code, Now, user.TotpLastStep) is { } step) { user.TotpLastStep = step; return true; }
        var hash = Secrets.HashToken(code);
        var left = user.RecoveryHashes.Split(',', StringSplitOptions.RemoveEmptyEntries).ToList();
        if (!left.Remove(hash)) return false;
        user.RecoveryHashes = string.Join(',', left);
        await audit.Write("signin.recovery", user.UserName, $"{left.Count} recovery codes left", user.StoreId, user);
        return true;
    }

    public async Task Start(HttpContext ctx, User user, string kind, Till? till)
    {
        var token = Secrets.NewToken();
        var life = kind == "office" ? TimeSpan.FromHours(8) : TimeSpan.FromHours(14);
        user.FailedCount = 0; user.LockedUntil = null; user.LastSignInAt = Now;
        await db.Sessions.Where(s => s.ExpiresAt < Now).ExecuteDeleteAsync();
        // Any earlier session in this browser ends here, so a planted session can never be taken over.
        if (me.Session is { } old) await db.Sessions.Where(s => s.Id == old.Id).ExecuteDeleteAsync();
        db.Sessions.Add(new Session { TokenHash = Secrets.HashToken(token), UserId = user.Id, Kind = kind, TillId = till?.Id, CreatedAt = Now, LastUsedAt = Now, ExpiresAt = Now + life, Ip = me.Ip });
        await audit.Write("signin", user.UserName, kind == "till" ? till!.Name : "Office", till?.StoreId ?? user.StoreId, user);
        await db.SaveChangesAsync();
        Cookies.Write(ctx, Cookies.Session, token);
    }

    /// <summary>
    /// For an admin who is locked out. Run on the server itself, with the server stopped:
    /// SmaRetail.Server --rescue username. Whoever can do that already has the database file.
    /// </summary>
    public async Task<string?> Rescue(string userName)
    {
        var name = userName.Trim().ToLowerInvariant();
        var user = await db.Users.FirstOrDefaultAsync(u => u.UserName == name && u.RemovedAt == null);
        if (user is null) return null;
        var once = Secrets.NewCode(16);
        user.PasswordHash = Secrets.Hash(once); user.MustChangePassword = true; user.Active = true; user.FailedCount = 0; user.LockedUntil = null;
        user.TotpEnabled = false; user.TotpSecret = null; user.RecoveryHashes = "";
        await db.SaveChangesAsync();
        await EndOthers(user.Id, null);
        await audit.Write("staff.rescued", user.UserName, "One-time password made on the server computer", user.StoreId);
        return once;
    }

    public async Task EndOthers(Guid userId, Guid? keep) =>
        await db.Sessions.Where(s => s.UserId == userId && s.Id != keep).ExecuteDeleteAsync();
}

/// <summary>
/// A new installation belongs to whoever can read the server's own screen or files,
/// not to the first person on the network who opens the page.
/// </summary>
public sealed class SetupCode(string dataDir)
{
    private string FilePath => Path.Combine(dataDir, "setup-code.txt");
    private string? _code;

    public string Issue()
    {
        _code = Secrets.NewCode(12);
        File.WriteAllText(FilePath, _code + Environment.NewLine);
        return _code;
    }

    public bool Matches(string? given) => _code is not null && System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(
        System.Text.Encoding.UTF8.GetBytes((given ?? "").Trim().ToUpperInvariant()), System.Text.Encoding.UTF8.GetBytes(_code));

    public void Finish() { _code = null; if (File.Exists(FilePath)) File.Delete(FilePath); }
}
