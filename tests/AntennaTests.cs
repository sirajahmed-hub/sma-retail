using System.Text.Json.Nodes;
using SmaRetail.Services;

namespace SmaRetail.Tests;

/// <summary>One reader for several counters, several readers for one counter, the gate, and how many cashiers there can be.</summary>
[Collection("shop")]
public class AntennaTests(Shop shop)
{
    private static object Job(int number, string purpose, Guid? till = null, int power = 0) => new { number, purpose, tillId = till, power };
    private object Body(string address, object[] jobs, int siren = 0, string? model = null, bool active = true, string name = "Shared") =>
        new { name, storeId = shop.Lahore, purpose = "stock", active, address, siren, model, jobs };
    private async Task<(Guid Id, string Key)> Add(object body) { var r = (await (await shop.OwnerNow()).Post("/rfid/readers", body)).Ok(); return ((Guid)r["id"]!, (string)r["key"]!); }
    private async Task Off(Guid id) => (await (await shop.OwnerNow()).Put($"/rfid/readers/{id}", new { name = "Off", storeId = shop.Lahore, purpose = "stock", active = false })).Ok();
    private async Task<JsonNode> One(Guid id) => (await (await shop.OwnerNow()).Get("/rfid/readers")).Ok().Body!.AsArray().First(r => (Guid)r!["id"]! == id)!;
    private static async Task Until(Func<Task<bool>> so, string what)
    {
        for (var i = 0; i < 300; i++) { if (await so()) return; await Task.Delay(50); }
        Assert.Fail("Waited too long for: " + what);
    }
    private static async Task<string[]> On(TestTill t) => [.. (await t.Http.Get("/till/reads/now")).Ok()["epcs"].AsArray().Select(e => (string)e!).Order()];
    private async Task<string[]> At(Guid id, int? antenna) => [.. (await (await shop.OwnerNow()).Get($"/rfid/readers/{id}/reads?from=0{(antenna is null ? "" : "&antenna=" + antenna)}")).Ok()["reads"].AsArray().Select(e => (string)e!["epc"]!).Order()];
    private Task<Answer> Send(string key, params (string Epc, int? Antenna, int Rssi)[] reads) =>
        shop.NewBrowser().Send(HttpMethod.Post, "/rfid/reads", new { reads = reads.Select(r => new { epc = r.Epc, antenna = r.Antenna, rssi = r.Rssi }) }, [("X-Reader-Key", key)], marked: false);

    [Fact]
    public async Task Each_antenna_of_one_reader_serves_its_own_counter()
    {
        var (first, second) = (await shop.OpenTill(), await shop.OpenTill());
        var (a, b, desk, both) = (Shop.Epc(), Shop.Epc(), Shop.Epc(), Shop.Epc());
        var v = await shop.Product(stock: 0, rfid: true);
        var thief = Shop.Epc();
        (await (await shop.OwnerNow()).Post("/rfid/link", new { variantId = v, storeId = shop.Lahore, epcs = new[] { thief }, addStock = true })).Ok();
        await using var reader = new PretendReader
        {
            Antennas = [1, 2, 3, 4],
            Each = new() { [1] = [(a, -50), (both, -70)], [2] = [(b, -50), (both, -45)], [3] = [(desk, -50)] },
            Hold = new(),
        };
        var (id, _) = await Add(Body(reader.Address, [Job(1, "till", first.Id, 20), Job(2, "till", second.Id, 20), Job(3, "stock", null, 26), Job(4, "door", null, 33)], siren: 3));
        // The first antenna has answered and the others have not. Nobody knows yet whose the shared tag is.
        await Until(async () => (await At(id, 1)).Length == 2, "the tags at antenna 1");
        Assert.Empty(await On(first));
        var hold = reader.Hold;
        reader.Hold = null;
        hold.SetResult();
        await Until(async () => (await On(first)).Length > 0 && (await On(second)).Length > 1 && (await At(id, 3)).Length > 0, "all antennas");
        Assert.Equal([a], await On(first)); // the tag both of them hear is nearer to the other counter
        Assert.Equal(new[] { b, both }.Order(), await On(second));
        Assert.Equal([desk], await At(id, 3));
        Assert.Equal(4, (await At(id, null)).Length);
        Assert.Equal((20, 20, 26, 33), (reader.PowerAt[1], reader.PowerAt[2], reader.PowerAt[3], reader.PowerAt[4]));
        Assert.Equal(0, reader.Output);

        // Unpaid at the gate. The alarm says which antenna, and the relay on port 3 goes on.
        reader.Each = new() { [4] = [(thief, -50)] };
        await Until(() => Task.FromResult(reader.Output == 3), "the siren on port 3");
        var alarm = (await (await shop.OwnerNow()).Get("/rfid/alerts?open=true")).Ok().Body!.AsArray().Single(x => (string?)x!["epc"] == thief)!;
        Assert.Equal(("Shared, antenna 4", 1), ((string?)alarm["reader"], (int)alarm["flag"]!));
        (await (await shop.OwnerNow()).Post($"/rfid/alerts/{alarm["id"]}/clear")).Ok();

        // An antenna that is unplugged is the trouble of its own counter only.
        reader.Antennas = [1, 3, 4];
        async Task<JsonNode> Reader(TestTill t) => (await t.Http.Get("/till/data")).Ok()["reader"]!;
        await Until(async () => (string?)(await Reader(second))["problem"] is not null, "the missing antenna");
        Assert.Equal("No antenna is connected to port 2 of Shared.", (string?)(await Reader(second))["problem"]);
        Assert.Null((string?)(await Reader(first))["problem"]);
        await Off(id);
    }

    [Fact]
    public async Task A_removed_reader_is_gone_at_once_and_old_door_alarms_keep_its_name()
    {
        var owner = await shop.OwnerNow();
        var till = await shop.OpenTill();
        var (v, thief) = (await shop.Product(stock: 0, rfid: true), Shop.Epc());
        (await owner.Post("/rfid/link", new { variantId = v, storeId = shop.Lahore, epcs = new[] { thief }, addStock = true })).Ok();
        await using var reader = new PretendReader { Antennas = [1, 4], Each = new() { [4] = [(thief, -50)] } };
        var body = Body(reader.Address, [Job(1, "till", till.Id, 20), Job(4, "door", null, 33)], siren: 34, name: "Old gate");
        var (id, _) = await Add(body);
        async Task<JsonNode> Alarm() => (await owner.Get("/rfid/alerts")).Ok().Body!.AsArray().First(x => (string?)x!["epc"] == thief)!;
        await Until(async () => (await owner.Get("/rfid/alerts")).Ok().Body!.AsArray().Any(x => (string?)x!["epc"] == thief), "the alarm");
        await Until(() => Task.FromResult(reader.Output != 0), "the siren");

        // Not by someone who may not set up readers.
        Assert.Equal(401, (int)(await till.Http.Send(HttpMethod.Delete, "/rfid/readers/" + id)).Status);
        (await (await shop.Office("Supervisor", shop.Lahore)).Http.Send(HttpMethod.Delete, "/rfid/readers/" + id)).Is(403, "auth.denied");
        (await (await shop.Office("Stock keeper", shop.Islamabad)).Http.Send(HttpMethod.Delete, "/rfid/readers/" + id)).Is(403, "auth.denied");
        Assert.Equal("Old gate", (string?)(await One(id))["name"]);
        (await owner.Send(HttpMethod.Delete, "/rfid/readers/" + id)).Ok();
        Assert.DoesNotContain((await owner.Get("/rfid/readers")).Ok().Body!.AsArray(), r => (Guid)r!["id"]! == id);
        Assert.Equal("Old gate, antenna 4", (string?)(await Alarm())["reader"]);
        Assert.Equal(0, (int)(await till.Http.Get("/till/data")).Ok()["reader"]!["here"]!);
        await Until(() => Task.FromResult(reader.Output == 0), "the siren to stop");

        // Nothing can be done with it any more, and it is not removed twice.
        (await owner.Put("/rfid/readers/" + id, body)).Is(404, "not.found");
        (await owner.Post($"/rfid/readers/{id}/siren")).Is(404, "not.found");
        (await owner.Post($"/rfid/readers/{id}/key")).Is(404, "not.found");
        (await owner.Send(HttpMethod.Delete, "/rfid/readers/" + id)).Is(404, "not.found");

        // The same device can be connected again, with its old address and place.
        var (again, _) = await Add(body);
        await Until(async () => (string?)(await One(again))["state"]?["kind"] == "on", "the reader to answer again");
        (await owner.Send(HttpMethod.Delete, "/rfid/readers/" + again)).Ok();
    }

    [Fact]
    public async Task The_beep_is_sent_once_and_again_only_when_it_is_changed()
    {
        var owner = await shop.OwnerNow();
        await using var reader = new PretendReader();
        object With(int? beep, string name = "Beeps") => new { name, storeId = shop.Lahore, purpose = "stock", active = true, address = reader.Address, jobs = new[] { Job(1, "stock", null, 20) }, beep };
        async Task Reads(Guid id) => await Until(async () => (string?)(await One(id))["state"]?["kind"] == "on", "the reader to work");
        var (id, _) = await Add(With(null));
        await Reads(id);
        Assert.Empty(reader.Beeps); // left as the reader is set
        (await owner.Put("/rfid/readers/" + id, With(2))).Ok();
        await Until(() => Task.FromResult(reader.Beeps.Count == 1), "the beep for every tag");
        Assert.Equal(2, (int)(await One(id))["beep"]!);
        var before = reader.Connections;
        (await owner.Put("/rfid/readers/" + id, With(2, "Beeps too"))).Ok(); // a new connection, the same beep
        await Until(() => Task.FromResult(reader.Connections > before), "the new connection");
        await Reads(id);
        Assert.Equal([2], reader.Beeps);
        (await owner.Put("/rfid/readers/" + id, With(0))).Ok();
        await Until(() => Task.FromResult(reader.Beeps.Count == 2), "the silence");
        Assert.Equal([2, 0], reader.Beeps);
        (await owner.Put("/rfid/readers/" + id, With(3))).Is(400, "reader.beep");
        (await owner.Send(HttpMethod.Delete, "/rfid/readers/" + id)).Ok();
    }

    [Fact]
    public async Task The_key_of_a_removed_reader_stops_working()
    {
        var (id, key) = await Add(Body("", [Job(1, "stock")], model: "U300", name: "Sends by itself"));
        (await Send(key, (Shop.Epc(), 1, -50))).Ok();
        (await (await shop.OwnerNow()).Send(HttpMethod.Delete, "/rfid/readers/" + id)).Ok();
        Assert.Equal(401, (int)(await Send(key, (Shop.Epc(), 1, -50))).Status);
    }

    [Theory]
    [InlineData("in-stock", false, true)]  // flag 1
    [InlineData("in-stock", true, true)]   // flag 0: picked, not paid
    [InlineData("sold", false, false)]     // flag 2
    public async Task The_gate_sounds_for_flag_1_and_0_and_not_for_2(string status, bool picked, bool sounds)
    {
        var v = await shop.Product(stock: 0, rfid: true);
        var tag = Shop.Epc();
        (await (await shop.OwnerNow()).Post("/rfid/link", new { variantId = v, storeId = shop.Lahore, epcs = new[] { tag }, addStock = true })).Ok();
        if (status == "sold") { var till = await shop.OpenTill(); await till.Sync("sale", till.Sale([(v, 1000, 11800, 1800)], epcs: [tag])); }
        if (picked) (await (await shop.OwnerNow()).Post("/rfid/status", new { epcs = new[] { tag }, status = "picked" })).Ok();
        var (id, key) = await Add(Body("", [Job(1, "stock"), Job(8, "door")], model: "U300", name: "U300 gate"));
        Assert.False((bool)(await Send(key, (tag, 1, -50))).Ok()["alarm"]!); // only the gate antenna sounds
        Assert.Equal(sounds, (bool)(await Send(key, (tag, 8, -50))).Ok()["alarm"]!);
        await Off(id);
    }

    [Fact]
    public async Task Readers_of_several_makes_work_together_at_one_counter()
    {
        var (t, other) = (await shop.OpenTill(), await shop.OpenTill());
        var (one, two, three, stray) = (Shop.Epc(), Shop.Epc(), Shop.Epc(), Shop.Epc());
        await using var cable = new PretendReader { Tags = [one] };
        var (a, _) = await Add(Body(cable.Address, [Job(1, "till", t.Id, 20)]));
        var (b, key) = await Add(Body("", [Job(2, "till", t.Id), Job(7, "till", other.Id)], model: "U300"));
        Assert.Equal(("U300", 2, "2,7"), ((string)(await One(b))["model"]!, (await One(b))["jobs"]!.AsArray().Count, (string)(await One(b))["antennas"]!));
        await Until(async () => (await On(t)).Contains(one), "the reader on the cable");
        // Antenna 5 has no place here, and a read without a number counts for the first antenna.
        var sent = (await Send(key, (two, 2, -50), (three, 7, -50), (stray, 5, -50))).Ok();
        Assert.Equal((2, 1), ((int)sent["accepted"]!, (int)sent["ignored"]!));
        Assert.Equal(new[] { one, two }.Order(), await On(t));
        Assert.Equal([three], await On(other));
        Assert.Equal(2, (int)(await t.Http.Get("/till/data")).Ok()["reader"]!["here"]!);
        var plain = Shop.Epc();
        (await Send(key, (plain, null, -50))).Ok();
        Assert.Contains(plain, await On(t));
        await Off(a); await Off(b);
        Assert.Equal(0, (int)(await t.Http.Get("/till/data")).Ok()["reader"]!["here"]!);
    }

    [Fact]
    public void A_tag_between_two_counters_stays_at_one()
    {
        var feed = new RfidFeed(shop.Clock);
        var (reader, till1, till2, epc) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Shop.Epc());
        var (a, b) = (new Spot(Guid.NewGuid(), 1, "till", till1, 20), new Spot(Guid.NewGuid(), 2, "till", till2, 20));
        Spot? Round(int? at1, int? at2) => feed.Nearest(reader, new[] { (a, at1), (b, at2) }.Where(x => x.Item2 is not null).Select(x => (x.Item1, new ReadIn(epc, x.Item2)))).Select(x => x.Spot).SingleOrDefault();
        Assert.Equal(a, Round(-50, -60));
        Assert.Equal(a, Round(-55, -52)); // a little stronger there is only the usual up and down
        Assert.Null(Round(null, -52));    // its own counter missed it once
        Assert.Equal(b, Round(-65, -50)); // now it was really carried over
        shop.Clock.Forward(TimeSpan.FromSeconds(4));
        Assert.Equal(a, Round(-60, null)); // gone for a while, then laid down here
    }

    [Fact]
    public async Task Antennas_are_checked_before_they_are_saved()
    {
        var owner = await shop.OwnerNow();
        var t = await shop.OpenTill();
        var elsewhere = await shop.OpenTill(shop.Islamabad);
        async Task No(string code, string address, params object[] jobs) => (await owner.Post("/rfid/readers", Body(address, jobs))).Is(400, code);
        await No("reader.antennas", "192.168.0.170");
        await No("reader.antennas", "192.168.0.170", Job(5, "stock"));
        await No("reader.antennas", "192.168.0.170", Job(0, "stock"));
        await No("reader.antennas", "", Job(17, "stock"));
        // A U300 has 8 or 4 antennas, and says which.
        foreach (var (model, most) in ((string, int)[])[("U300", 8), ("U300-4", 4)])
        {
            (await owner.Post("/rfid/readers", Body("", [Job(most + 1, "stock")], model: model))).Is(400, "reader.antennas");
            var (u300, _) = await Add(Body("", [Job(most, "stock")], model: model));
            Assert.Equal(model, (string)(await One(u300))["model"]!);
            await Off(u300);
        }
        await No("reader.antennas", "192.168.0.170", Job(1, "stock"), Job(1, "door"));
        await No("reader.power", "192.168.0.170", Job(1, "stock", null, 20), Job(2, "door"));
        await No("reader.power", "192.168.0.170", Job(1, "stock", null, 40));
        await No("reader.purpose", "192.168.0.170", Job(1, "stock"), Job(2, "roof"));
        await No("reader.till", "192.168.0.170", Job(1, "stock"), Job(2, "till"));
        await No("reader.till", "192.168.0.170", Job(1, "till", t.Id), Job(2, "till", elsewhere.Id));
        await No("reader.shelf", "", Job(1, "stock"), Job(2, "shelf"));
        (await (await shop.Office("Supervisor", shop.Lahore)).Http.Post("/rfid/readers", Body("", [Job(1, "stock")]))).Is(403, "auth.denied");
        // Moving an antenna keeps the others, and taking its place away removes it.
        var (id, _) = await Add(Body("", [Job(1, "till", t.Id), Job(2, "stock"), Job(3, "door")]));
        var before = await shop.Query<Guid>("SELECT Id FROM RfidAntennas WHERE ReaderId = @r AND Number = 1", ("@r", id));
        (await owner.Put($"/rfid/readers/{id}", Body("", [Job(1, "till", t.Id), Job(3, "stock")]))).Ok();
        Assert.Equal(before, await shop.Query<Guid>("SELECT Id FROM RfidAntennas WHERE ReaderId = @r AND Number = 1", ("@r", id)));
        Assert.Equal(["1 till", "3 stock"], (await One(id))["jobs"]!.AsArray().Select(j => $"{j!["number"]} {j["purpose"]}"));
        await Off(id);
        Assert.Equal(0, await shop.Query<int>("SELECT count(*) FROM RfidAntennas WHERE ReaderId = @r", ("@r", id)));
    }

    [Fact]
    public async Task Only_an_admin_sets_the_range_and_tries_the_alarm()
    {
        var owner = await shop.OwnerNow();
        await using var reader = new PretendReader { Antennas = [1, 4], Each = [] };
        var (id, _) = await Add(Body(reader.Address, [Job(1, "stock"), Job(4, "door")], siren: 4));
        await Until(async () => (string?)(await One(id))["state"]?["kind"] == "on", "the reader");
        var keeper = (await shop.Office("Stock keeper", shop.Lahore)).Http;
        object With(int first, int second) => Body(reader.Address, [Job(1, "stock", null, first), Job(4, "door", null, second)], siren: 4);
        foreach (var who in new[] { keeper, (await shop.Office("Manager", shop.Lahore)).Http })
        {
            (await who.Put($"/rfid/readers/{id}", With(22, 26))).Is(403, "auth.denied");
            (await who.Post("/rfid/readers", With(22, 26))).Is(403, "auth.denied");
            (await who.Post("/rfid/readers/test", new { address = reader.Address })).Is(403, "auth.denied");
            (await who.Send(HttpMethod.Delete, $"/rfid/readers/{id}")).Is(403, "auth.denied");
            (await who.Post($"/rfid/readers/{id}/siren")).Is(403, "auth.denied");
            (await who.Get("/rfid/readers")).Ok(); // to read with it, they still see it
        }
        (await owner.Put($"/rfid/readers/{id}", With(22, 26))).Ok();
        Assert.Equal(["22", "26"], (await One(id))["jobs"]!.AsArray().Select(j => j!["power"]!.ToString()));
        await Until(() => Task.FromResult(reader.PowerAt.GetValueOrDefault(1) == 22 && reader.PowerAt.GetValueOrDefault(4) == 26), "the new ranges");
        await Until(async () => (string?)(await One(id))["state"]?["kind"] == "on", "the reader again");
        (await (await shop.Office("Supervisor", shop.Lahore)).Http.Post($"/rfid/readers/{id}/siren")).Is(403, "auth.denied");
        Assert.Contains("Port 4", (string)(await owner.Post($"/rfid/readers/{id}/siren")).Ok()["text"]!);
        await Until(() => Task.FromResult(reader.Output == 4), "the siren on port 4");
        await Off(id);
        (await owner.Post($"/rfid/readers/{id}/siren")).Is(400, "reader.siren");
    }

    [Fact]
    public async Task Under_20_dBm_the_reader_keeps_the_setting_and_it_is_written_only_when_it_changes()
    {
        var owner = await shop.OwnerNow();
        await using var reader = new PretendReader { Antennas = [1, 2], Tags = [Shop.Epc()] };
        object With(int first, int second) => Body(reader.Address, [Job(1, "stock", null, first), Job(2, "door", null, second)]);
        async Task Reads(int first, int second)
        {
            reader.PowerAt.Clear();
            await Until(() => Task.FromResult(reader.PowerAt.GetValueOrDefault(1) == first && reader.PowerAt.GetValueOrDefault(2) == second), $"reading with {first} and {second} dBm");
        }
        var (id, _) = await Add(With(20, 33));
        await Reads(20, 33);
        Assert.Equal(0, reader.Writes); // from 20 dBm on, its memory is left alone

        (await owner.Put($"/rfid/readers/{id}", With(3, 33))).Ok();
        await Reads(3, 33);
        Assert.Equal((1, "3,33"), (reader.Writes, string.Join(',', reader.Kept[..2])));
        // The line breaks and comes back. The reader kept it, so it is not written again.
        await reader.Unplug();
        await Until(async () => (string?)(await One(id))["state"]?["kind"] == "problem", "the break to be seen");
        reader.PlugIn();
        await Reads(3, 33);
        Assert.Equal(1, reader.Writes);

        (await owner.Put($"/rfid/readers/{id}", With(26, 33))).Ok();
        await Reads(26, 33);
        Assert.Equal(1, reader.Writes);
        // The same low setting once more: what it was given for a while must not stay in force.
        (await owner.Put($"/rfid/readers/{id}", With(3, 33))).Ok();
        await Reads(3, 33);
        (await owner.Put($"/rfid/readers/{id}", With(2, 33))).Is(400, "reader.power");
        (await owner.Put($"/rfid/readers/{id}", With(34, 33))).Is(400, "reader.power");
        await Off(id);

        // One that does not go that low goes on reading with the least it can, and says so.
        await using var other = new PretendReader { Antennas = [1], Tags = [Shop.Epc()], Least = 20 };
        var (second, _) = await Add(Body(other.Address, [Job(1, "stock", null, 5)]));
        await Until(() => Task.FromResult(other.PowerAt.GetValueOrDefault(1) == 20), "reading with 20 dBm");
        await Until(async () => ((string?)(await One(second))["state"]?["text"])?.Contains("does not go below 20 dBm") == true, "the note");
        Assert.Equal(0, other.Writes);
        await Off(second);
    }

    [Fact]
    public async Task An_empty_socket_is_seen_when_the_reader_does_not_say_so()
    {
        await using var reader = new PretendReader { OwnCheck = false, Antennas = [1, 3], Tags = [Shop.Epc()] };
        var (id, _) = await Add(Body(reader.Address, [Job(1, "stock", null, 26), Job(2, "door", null, 33)], siren: 3));
        async Task<string> Sockets(string which) => string.Join(",", (await One(id))["state"]?[which]?.AsArray().Select(a => (int)a!) ?? []);
        await Until(async () => (await Sockets("missing")).Length > 0, "the empty socket");
        Assert.Equal("2", await Sockets("missing"));
        Assert.Equal("1,3", await Sockets("plugged")); // 3 has an antenna and no place yet
        Assert.Contains("No antenna on port 2", (string)(await One(id))["state"]!["text"]!);
        await Until(async () => (await At(id, 1)).Length == 1, "the tag at antenna 1");
        Assert.Equal(0, reader.SentIntoNothing);
        Assert.False(reader.PowerAt.ContainsKey(2));
        // Plugged in later, it is used by itself.
        reader.Antennas = [1, 2, 3];
        await Until(() => Task.FromResult(reader.PowerAt.GetValueOrDefault(2) == 33), "antenna 2 after it was plugged in");
        await Until(async () => (await Sockets("missing")).Length == 0, "no empty socket");
        var said = (await (await shop.OwnerNow()).Post("/rfid/readers/test", new { address = reader.Address })).Ok();
        Assert.Contains("Antennas connected: 1, 2, 3.", (string)said["text"]!);
        await Off(id);
        // The antenna is in another socket than the one that is used.
        await using var wrong = new PretendReader { OwnCheck = false, Antennas = [4] };
        (id, _) = await Add(Body(wrong.Address, [Job(1, "stock")]));
        await Until(async () => (string?)(await One(id))["state"]?["kind"] == "problem", "the wrong socket");
        Assert.Equal("The antenna is in socket 4, but socket 1 is the one in use.", (string?)(await One(id))["state"]!["text"]);
        await Off(id);
        Assert.Equal((0, 0), (reader.SentIntoNothing, wrong.SentIntoNothing));
    }

    [Fact]
    public async Task The_alarm_can_switch_both_ports_and_is_silent_again_when_the_reader_is_switched_off()
    {
        var owner = await shop.OwnerNow();
        await using var reader = new PretendReader();
        (await owner.Post("/rfid/readers", Body(reader.Address, [Job(1, "door")], siren: 5))).Is(400, "reader.siren");
        var (id, _) = await Add(Body(reader.Address, [Job(1, "door")], siren: 34));
        await Until(async () => (string?)(await One(id))["state"]?["kind"] == "on", "the reader");
        Assert.Equal(0, reader.Output);
        var v = await shop.Product(stock: 0, rfid: true);
        var tag = Shop.Epc();
        (await owner.Post("/rfid/link", new { variantId = v, storeId = shop.Lahore, epcs = new[] { tag }, addStock = true })).Ok();
        reader.Tags = [tag];
        await Until(() => Task.FromResult(reader.Output == 34), "both ports");
        reader.Tags = [];
        await Until(() => Task.FromResult(reader.Output == 0), "silence after 10 seconds");
        Assert.Equal("Ports 3 and 4 are on for 10 seconds.", (string)(await owner.Post($"/rfid/readers/{id}/siren")).Ok()["text"]!);
        await Until(() => Task.FromResult(reader.Output == 34), "both ports for the test");
        await Off(id);
        await Until(() => Task.FromResult(reader.Output == 0), "silence when it is switched off");
    }

    [Fact]
    public async Task Two_readers_on_the_network_read_at_the_same_time()
    {
        var tills = new List<TestTill>();
        for (var i = 0; i < 4; i++) tills.Add(await shop.OpenTill());
        string[] tags = [Shop.Epc(), Shop.Epc(), Shop.Epc(), Shop.Epc()];
        await using var one = new PretendReader { OwnCheck = false, Antennas = [1, 2], Each = new() { [1] = [(tags[0], -50)], [2] = [(tags[1], -50)] } };
        await using var two = new PretendReader { OwnCheck = false, Antennas = [1, 2], Each = new() { [1] = [(tags[2], -50)], [2] = [(tags[3], -50)] } };
        var (first, _) = await Add(Body(one.Address, [Job(1, "till", tills[0].Id, 20), Job(2, "till", tills[1].Id, 20)], name: "Reader 1"));
        var (second, _) = await Add(Body(two.Address, [Job(1, "till", tills[2].Id, 20), Job(2, "till", tills[3].Id, 20)], name: "Reader 2"));
        async Task<bool> Works(int till) => (await On(tills[till])).SequenceEqual([tags[till]]);
        for (var i = 0; i < 4; i++) { var till = i; await Until(() => Works(till), $"the tag of till {till + 1}"); }
        foreach (var id in new[] { first, second }) Assert.Equal("on", (string?)(await One(id))["state"]!["kind"]);
        // Both stay on their one line. Neither had to give way to the other.
        Assert.Equal((1, 1), (one.Connections, two.Connections));

        // One of them loses its cable. The tills of the other sell on.
        await two.Unplug();
        await Until(async () => (string?)(await One(second))["state"]?["kind"] == "problem", "the reader without its cable");
        Assert.Equal("on", (string?)(await One(first))["state"]!["kind"]);
        shop.Clock.Forward(TimeSpan.FromSeconds(11)); // what was read before does not count any more
        await Until(async () => await Works(0) && await Works(1), "the first reader, still reading");
        Assert.Empty(await On(tills[2]));
        two.PlugIn();
        await Until(async () => await Works(2) && await Works(3), "the second reader after its cable is back");
        await Off(first);
        await Off(second);
    }

    [Fact]
    public async Task An_admin_sets_how_many_cashiers_there_can_be()
    {
        var owner = await shop.OwnerNow();
        async Task<JsonNode> List(string q = "") => (await owner.Get("/admin/users?size=10&q=" + q)).Ok().Body!;
        Task<Answer> Limit(string n) => owner.Put("/admin/settings", new Dictionary<string, string> { ["staff.cashiers"] = n });
        object Person(string role, string code, bool active = true) => new { userName = "limit" + code, fullName = "Limit " + code, staffCode = code, roleId = shop.Roles[role], storeId = shop.Lahore, active };
        var one = await shop.AddPerson("Cashier", shop.Lahore);
        Assert.Equal(99_999, (int)(await List())["most"]!);
        var now = (int)(await List())["cashiers"]!;
        try
        {
            foreach (var bad in (string[])["0", "100000", "-5", "many", ""]) Assert.Equal(400, (int)(await Limit(bad)).Status);
            if (now > 1) (await Limit((now - 1).ToString())).Is(409, "staff.cashiers");
            (await Limit(now.ToString())).Ok();
            (await owner.Post("/admin/users", Person("Cashier", "77001"))).Is(409, "staff.cashiers");
            var lead = (Guid)(await owner.Post("/admin/users", Person("Supervisor", "77002"))).Ok()["id"]!; // no cashier, so no limit
            (await owner.Put($"/admin/users/{lead}", Person("Cashier", "77002"))).Is(409, "staff.cashiers");
            var off = (Guid)(await owner.Post("/admin/users", Person("Cashier", "77003", active: false))).Ok()["id"]!;
            (await owner.Put($"/admin/users/{off}", Person("Cashier", "77003"))).Is(409, "staff.cashiers");
            // Whoever is a cashier already can still be changed, and a place is free again when someone leaves.
            object Same(bool active) => new { userName = one.UserName, fullName = "Still here", staffCode = one.StaffCode, roleId = shop.Roles["Cashier"], storeId = shop.Lahore, active };
            (await owner.Put($"/admin/users/{one.Id}", Same(true))).Ok();
            (await owner.Put($"/admin/users/{one.Id}", Same(false))).Ok();
            (await owner.Put($"/admin/users/{off}", Person("Cashier", "77003"))).Ok();
            Assert.Equal(now, (int)(await List())["cashiers"]!);
        }
        finally { (await Limit("99999")).Ok(); }
        // The list comes in pages and can be searched.
        Assert.Equal(["Limit 77002", "Limit 77003"], (await List("limit 7700"))["rows"]!.AsArray().Select(u => (string)u!["fullName"]!));
        Assert.True((int)(await List())["total"]! >= (await List())["rows"]!.AsArray().Count && (await List())["rows"]!.AsArray().Count <= 10);
        (await (await shop.Office("Manager", shop.Lahore)).Http.Put("/admin/settings", new Dictionary<string, string> { ["staff.cashiers"] = "5" })).Is(403, "auth.denied");
    }
}
