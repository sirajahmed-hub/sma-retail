using Microsoft.AspNetCore.DataProtection;
using SmaRetail.Services;

namespace SmaRetail.Tests;

[Collection("shop")]
public class HandheldTests(Shop shop)
{
    [Fact]
    public async Task An_epc_made_here_waits_until_the_handheld_writes_it_on_a_tag()
    {
        var owner = await shop.OwnerNow();
        var v = await shop.Product(stock: 3000, rfid: true);
        async Task<List<string>> Waiting(string made = "true") => [.. (await owner.Get($"/rfid/tags?variantId={v}&storeId={shop.Lahore}&status=in-stock&made={made}")).Ok()["rows"].AsArray().Select(x => (string)x!["epc"]!)];
        var epcs = await Waiting();
        Assert.Equal((3, 0), (epcs.Count, (await Waiting("false")).Count));

        (await owner.Post("/rfid/written", new { epc = epcs[0] })).Ok();
        Assert.DoesNotContain(epcs[0], await Waiting());
        Assert.Equal([epcs[0]], await Waiting("false"));
        // A second tag with the same EPC would be counted as the same piece.
        (await owner.Post("/rfid/written", new { epc = epcs[0] })).Is(409, "epc.written");
        (await owner.Post("/rfid/written", new { epc = Shop.Epc() })).Is(404, "not.found");
        Assert.Equal(3000, await shop.OnHand(v));
        Assert.NotEqual(200, (int)(await shop.NewBrowser().Post("/rfid/written", new { epc = epcs[1] })).Status);
    }

    [Fact]
    public async Task The_app_is_told_what_kind_of_item_it_scanned()
    {
        var v = await shop.Product(stock: 1000, rfid: true, expiry: true);
        var item = (await (await shop.OwnerNow()).Get($"/inventory/check?id={v}")).Ok()["item"]!;
        Assert.Equal((true, true, false, false), ((bool)item["trackExpiry"]!, (bool)item["trackRfid"]!, (bool)item["serialized"]!, (bool)item["soldByWeight"]!));
    }

    [Fact]
    public async Task The_address_for_handhelds_is_off_until_it_is_set()
    {
        var r = (await (await shop.OwnerNow()).Get("/rfid/handheld")).Ok();
        Assert.Equal((false, 0, null), ((bool)r["on"]!, r["urls"].AsArray().Count, (string?)r["code"]));
        (await shop.NewBrowser().Get("/rfid/handheld")).Is(401, "auth.required");
        // The till's set-up window says so too: there is no address yet to open on another computer.
        var till = (await (await shop.OwnerNow()).Post("/admin/tills", new { storeId = shop.Lahore, name = "Far till" })).Ok();
        Assert.Empty(till["urls"].AsArray());
    }

    [Fact]
    public void The_certificate_stays_the_same_and_its_key_is_sealed()
    {
        var dir = Directory.CreateTempSubdirectory("sma-handheld-");
        try
        {
            var keys = DataProtectionProvider.Create(new DirectoryInfo(Path.Combine(dir.FullName, "keys")));
            var first = new Handhelds(dir.FullName, "https://127.0.0.1:5443");
            var code = first.Code(keys);
            Assert.Matches("^[0-9A-F]{64}$", code);
            Assert.Equal(code, new Handhelds(dir.FullName, "https://127.0.0.1:5443").Code(keys));
            Assert.Equal((true, "https://127.0.0.1:5443"), (first.On, first.Urls().Single()));
            Assert.True(first.Certificate(keys).HasPrivateKey);
            Assert.ThrowsAny<Exception>(() => System.Security.Cryptography.X509Certificates.X509CertificateLoader.LoadPkcs12FromFile(Path.Combine(dir.FullName, "handheld.key"), null));
            // Another computer cannot open the key, so it makes its own certificate.
            Assert.NotEqual(code, new Handhelds(dir.FullName, "https://*:5443").Code(DataProtectionProvider.Create(new DirectoryInfo(Path.Combine(dir.FullName, "other")))));
        }
        finally { dir.Delete(true); }
    }

    [Theory]
    [InlineData(null, false, "")]
    [InlineData(" ", false, "")]
    [InlineData("https://*:5443", true, "https://*:5443")]
    [InlineData("https://192.168.1.10:5443/", true, "https://192.168.1.10:5443")]
    public void The_setting_names_an_address(string? setting, bool on, string listen)
    {
        var h = new Handhelds(Path.GetTempPath(), setting);
        Assert.Equal((on, listen), (h.On, h.On ? h.Listen : ""));
    }

    [Theory]
    [InlineData("http://*:5443")] // never without encryption
    [InlineData("5443")]
    [InlineData("https://shop.example.com:5443")] // a real name needs a real certificate
    public void Anything_else_is_refused(string setting) => Assert.Throws<InvalidOperationException>(() => new Handhelds(Path.GetTempPath(), setting));
}
