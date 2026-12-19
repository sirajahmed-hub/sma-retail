using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.DataProtection;

namespace SmaRetail.Services;

/// <summary>
/// An HTTPS address on the shop's own network for the handheld app. It is off unless the setting "Handhelds" names one, such as https://*:5443.
/// A shop has no public name that a certificate could be bought for, so the program makes its own. The app gets the code of that certificate
/// from the QR code on the Readers page, and from then on talks to nothing else.
/// </summary>
public sealed class Handhelds(string dataDir, string? address)
{
    public const string Setting = "Handhelds";
    private readonly Lock _gate = new();
    private readonly Uri? _address = Parse(address);
    private X509Certificate2? _certificate;

    public bool On => _address is not null;

    /// <summary>What the program listens on, in the way Kestrel writes it.</summary>
    public string Listen => $"https://{(Everywhere ? "*" : _address!.Host)}:{_address!.Port}";

    private bool Everywhere => _address!.Host == "0.0.0.0";

    private static Uri? Parse(string? address)
    {
        if (string.IsNullOrWhiteSpace(address)) return null;
        var plain = address.Trim().TrimEnd('/').Replace("//*", "//0.0.0.0").Replace("//+", "//0.0.0.0");
        return Uri.TryCreate(plain, UriKind.Absolute, out var u) && u.Scheme == "https" && IPAddress.TryParse(u.Host, out _) && u.PathAndQuery == "/" ? u
            : throw new InvalidOperationException($"The setting {Setting} is an address such as https://*:5443. It cannot be \"{address}\".");
    }

    /// <summary>The addresses of this computer in the shop's network. The one that leads to the router comes first.</summary>
    public List<string> Hosts() => !On ? [] : !Everywhere ? [_address!.Host] : [.. NetworkInterface.GetAllNetworkInterfaces()
        .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback).Select(n => n.GetIPProperties())
        .OrderByDescending(p => p.GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any)))
        .SelectMany(p => p.UnicastAddresses).Select(a => a.Address).Where(a => a.AddressFamily == AddressFamily.InterNetwork && D2184Reader.IsPrivate(a) && a.GetAddressBytes()[0] != 169).Select(a => a.ToString()).Distinct()];

    public List<string> Urls() => [.. Hosts().Select(h => $"https://{h}:{_address!.Port}")];

    /// <summary>The same certificate every time, or the handhelds would have to be paired again. Its key is sealed like the other keys of the shop.</summary>
    public X509Certificate2 Certificate(IDataProtectionProvider protection)
    {
        lock (_gate)
        {
            if (_certificate is not null) return _certificate;
            var seal = protection.CreateProtector("handheld certificate");
            var file = Path.Combine(dataDir, "handheld.key");
            if (File.Exists(file))
                try { return _certificate = Load(seal.Unprotect(File.ReadAllBytes(file))); }
                catch (CryptographicException) { } // made on another computer, or spoiled: start again with a new one
            using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
            var ask = new CertificateRequest("CN=SMA Retail", key, HashAlgorithmName.SHA256);
            ask.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
            ask.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature, true));
            ask.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension([new Oid("1.3.6.1.5.5.7.3.1")], false));
            using var made = ask.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddYears(10));
            var bytes = made.Export(X509ContentType.Pfx);
            File.WriteAllBytes(file, seal.Protect(bytes));
            return _certificate = Load(bytes);
        }
    }

    private static X509Certificate2 Load(byte[] pfx) => X509CertificateLoader.LoadPkcs12(pfx, null);

    /// <summary>How the app recognises this server: the SHA-256 of its certificate.</summary>
    public string Code(IDataProtectionProvider protection) => Convert.ToHexString(Certificate(protection).GetCertHash(HashAlgorithmName.SHA256));
}
