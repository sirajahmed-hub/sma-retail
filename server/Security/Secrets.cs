using System.Security.Cryptography;
using System.Text;

namespace SmaRetail.Security;

public static class Secrets
{
    private const int Iterations = 600_000, SaltBytes = 16, HashBytes = 32;

    /// <summary>A random token for a cookie, a reader key or an approval. Only its hash is stored.</summary>
    public static string NewToken() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32));

    public static string HashToken(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    /// <summary>A short code a person can read out and type. No letters that look alike.</summary>
    public static string NewCode(int length)
    {
        const string letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
        return RandomNumberGenerator.GetString(letters, length);
    }

    /// <summary>Slow salted hash for passwords and PINs (PBKDF2-SHA256).</summary>
    public static string Hash(string secret)
    {
        var salt = RandomNumberGenerator.GetBytes(SaltBytes);
        var hash = Rfc2898DeriveBytes.Pbkdf2(secret, salt, Iterations, HashAlgorithmName.SHA256, HashBytes);
        return $"pbkdf2${Iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    private static readonly string Decoy = Hash(NewToken());

    /// <summary>Takes the same time whether or not the account exists, so names cannot be guessed by timing.</summary>
    public static bool Verify(string secret, string? stored)
    {
        var parts = (string.IsNullOrEmpty(stored) ? Decoy : stored).Split('$');
        var expected = Convert.FromBase64String(parts[3]);
        var actual = Rfc2898DeriveBytes.Pbkdf2(secret, Convert.FromBase64String(parts[2]), int.Parse(parts[1]), HashAlgorithmName.SHA256, expected.Length);
        return CryptographicOperations.FixedTimeEquals(actual, expected) && !string.IsNullOrEmpty(stored);
    }

    private static readonly string[] CommonWords = ["password", "qwerty", "letmein", "welcome", "admin", "iloveyou", "123456", "abcdef", "pakistan", "smaretail"];

    public static void CheckPassword(string password, string userName)
    {
        if (password.Length < 12) throw new Refuse("password.short", "Use at least 12 characters. A short sentence works well.");
        if (password.Length > 200) throw new Refuse("password.long", "Use at most 200 characters.");
        if (password.Distinct().Count() < 5) throw new Refuse("password.weak", "That password repeats too few characters.");
        var lower = password.ToLowerInvariant();
        if (userName.Length >= 3 && lower.Contains(userName.ToLowerInvariant())) throw new Refuse("password.weak", "Do not use your user name in the password.");
        var rest = CommonWords.Aggregate(lower, (s, w) => s.Replace(w, ""));
        if (rest.Length < 6) throw new Refuse("password.weak", "That password is too easy to guess.");
    }

    public static void CheckPin(string pin)
    {
        if (pin.Length is < 6 or > 10 || !pin.All(char.IsAsciiDigit)) throw new Refuse("pin.format", "A PIN is 6 to 10 digits.");
        var steps = pin.Zip(pin.Skip(1), (a, b) => b - a).Distinct().ToList();
        if (steps.Count == 1 && steps[0] is 0 or 1 or -1 || pin.Distinct().Count() < 3)
            throw new Refuse("pin.weak", "That PIN is too easy to guess.");
    }
}

/// <summary>Time-based codes from an authenticator app (RFC 6238: SHA-1, 6 digits, 30 seconds).</summary>
public static class Totp
{
    private const string Base32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    public static string NewSecret() => RandomNumberGenerator.GetString(Base32, 32);

    public static string Code(string secret, long step)
    {
        var key = Decode(secret);
        Span<byte> msg = stackalloc byte[8];
        System.Buffers.Binary.BinaryPrimitives.WriteInt64BigEndian(msg, step);
        Span<byte> h = stackalloc byte[20];
        HMACSHA1.HashData(key, msg, h);
        var at = h[19] & 0xf;
        var n = ((h[at] & 0x7f) << 24) | (h[at + 1] << 16) | (h[at + 2] << 8) | h[at + 3];
        return (n % 1_000_000).ToString("000000");
    }

    /// <summary>Returns the step the code belongs to, or null. Pass the last used step so a code works only once.</summary>
    public static long? Match(string secret, string code, DateTime nowUtc, long lastStep)
    {
        code = code.Replace(" ", "");
        var now = new DateTimeOffset(DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc)).ToUnixTimeSeconds() / 30;
        for (var s = now - 1; s <= now + 1; s++)
            if (s > lastStep && CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Code(secret, s)), Encoding.ASCII.GetBytes(code)))
                return s;
        return null;
    }

    private static byte[] Decode(string s)
    {
        var output = new List<byte>();
        int bits = 0, value = 0;
        foreach (var c in s)
        {
            value = (value << 5) | Base32.IndexOf(c);
            bits += 5;
            if (bits >= 8) { output.Add((byte)(value >> (bits - 8))); bits -= 8; value &= (1 << bits) - 1; }
        }
        return [.. output];
    }
}
