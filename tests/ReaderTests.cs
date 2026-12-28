using System.Net;
using System.Net.Sockets;
using System.Text.Json.Nodes;
using SmaRetail.Services;

namespace SmaRetail.Tests;

/// <summary>Answers on a network port the way the D2184B's protocol document says a reader does. It is not the reader itself.</summary>
public sealed class PretendReader : IAsyncDisposable
{
    private readonly CancellationTokenSource _stop = new();
    private TcpListener _listener;
    private Task _work;
    public volatile string[] Tags = [];
    /// <summary>What lies before each antenna and how strongly it answers, in dBm, when the antennas do not all see the same.</summary>
    public volatile Dictionary<int, (string Epc, int Rssi)[]>? Each;
    /// <summary>The power each antenna was last read with.</summary>
    public readonly System.Collections.Concurrent.ConcurrentDictionary<int, int> PowerAt = new();
    public volatile int[] Antennas = [1];
    /// <summary>Spoils the checksum of the next tag message.</summary>
    public volatile bool Garble;
    public volatile bool Silent;
    /// <summary>The power it was given for a while. 0 when there is none, and then what it keeps counts.</summary>
    public volatile int Power, Connections;
    /// <summary>What it keeps for antennas 1 to 4, how often that was written, and the least it takes.</summary>
    public volatile int[] Kept = [30, 30, 30, 30];
    public volatile int Writes, Least;
    /// <summary>Every beep setting it was sent. The real one writes each into its lasting memory.</summary>
    public readonly System.Collections.Concurrent.ConcurrentQueue<int> Beeps = new();
    /// <summary>The outputs that are switched on: 0, 3, 4, or 34 for both.</summary>
    public volatile int Output;
    /// <summary>Whether it says by itself that a socket is empty. The shop's own reader does not.</summary>
    public volatile bool OwnCheck = true;
    /// <summary>How often it was told to read with an empty socket.</summary>
    public volatile int SentIntoNothing;
    /// <summary>While this is set, tags are told but the round does not end, as with a crowd of tags.</summary>
    public volatile TaskCompletionSource? Hold;
    public int Port { get; }
    public string Address => $"127.0.0.1:{Port}";

    public PretendReader()
    {
        _listener = new(IPAddress.Loopback, 0);
        _listener.Start();
        Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
        _work = Task.Run(() => Accept(_listener));
    }

    public async Task Unplug() { _listener.Stop(); await _cut.CancelAsync(); await _work; }
    public void PlugIn() { _cut = new(); _listener = new(IPAddress.Loopback, Port); _listener.Start(); _work = Task.Run(() => Accept(_listener)); }
    private CancellationTokenSource _cut = new();

    private async Task Accept(TcpListener on)
    {
        while (true)
        {
            TcpClient c;
            try { c = await on.AcceptTcpClientAsync(_stop.Token); } catch (Exception e) when (e is SocketException or OperationCanceledException or ObjectDisposedException or InvalidOperationException) { return; }
            Interlocked.Increment(ref Connections);
            using (c) try { await Serve(c.GetStream()); } catch (Exception e) when (e is IOException or OperationCanceledException) { }
        }
    }

    private async Task Serve(NetworkStream s)
    {
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(_stop.Token, _cut.Token);
        var came = new List<byte>();
        var buffer = new byte[256];
        var antenna = 1;
        while (true)
        {
            while (D2184Message.Take(came) is { } m)
            {
                if (Silent) continue;
                var answer = new List<byte>();
                void Say(params byte[] data) => answer.AddRange(new D2184Message(m.Command, data).ToBytes());
                switch (m.Command)
                {
                    case 0x72: Say(6, 9); break;
                    case 0x66 when m.Data[0] < 20: Say(0x48); break; // for a while only from 20 dBm
                    case 0x66: Power = m.Data[0]; Say(0x10); break;
                    case 0x76 when m.Data.Any(p => p < Least): Say(0x48); break;
                    case 0x76: Kept = [.. m.Data.Select(p => (int)p)]; Power = 0; Interlocked.Increment(ref Writes); Say(0x10); break;
                    case 0x77:
                        var now = Power > 0 ? [Power, Power, Power, Power] : Kept;
                        Say([.. now.Distinct().Count() == 1 ? now[..1].Select(p => (byte)p) : now.Select(p => (byte)p)]); break;
                    case 0x7A: Beeps.Enqueue(m.Data[0]); Say(0x10); break;
                    case 0x61:
                        var others = Output == 34 ? 7 - m.Data[0] : Output == m.Data[0] ? 0 : Output;
                        Output = m.Data[1] == 0 ? others : others == 0 ? m.Data[0] : 34;
                        Say(0x10); break;
                    case 0x79: Say(1, 7, 57); break;
                    case 0x7E: Say(Antennas.Contains(antenna) ? (byte)22 : (byte)2); break;
                    case 0x74: antenna = m.Data[0] + 1; Say(antenna > 4 ? (byte)0x47 : (byte)0x10); break;
                    case 0x89 when !Antennas.Contains(antenna): SentIntoNothing++; if (OwnCheck) Say(0x22); else Say((byte)(antenna - 1), 0, 40, 0, 0, 0, 0); break;
                    case 0x89:
                        PowerAt[antenna] = Power > 0 ? Power : Kept[antenna - 1];
                        foreach (var (t, rssi) in Each is { } each ? each.GetValueOrDefault(antenna, []) : [.. Tags.Select(t => (t, -50))])
                        {
                            Say([(byte)(antenna - 1), 0x30, 0x00, .. Convert.FromHexString(t), (byte)(rssi + 129)]);
                            if (Garble) { answer[^1] ^= 0x55; Garble = false; }
                        }
                        if (Hold is { } hold) { await s.WriteAsync(answer.ToArray(), stop.Token); answer.Clear(); await hold.Task.WaitAsync(stop.Token); }
                        Say((byte)(antenna - 1), 0, 40, 0, 0, 0, (byte)Tags.Length);
                        break;
                }
                // A cable gives the bytes in whatever pieces it likes.
                foreach (var piece in answer.Chunk(7)) { await s.WriteAsync(piece, stop.Token); await s.FlushAsync(stop.Token); }
            }
            var n = await s.ReadAsync(buffer, stop.Token);
            if (n == 0) return;
            came.AddRange(buffer.AsSpan(0, n));
        }
    }

    public async ValueTask DisposeAsync() { await _stop.CancelAsync(); _listener.Stop(); await _work; }
}

public class ReaderMessageTests
{
    [Fact]
    public void A_message_is_built_the_way_the_protocol_document_shows()
    {
        // "Get firmware version", and "set work antenna" to the first one, with their checksums worked out by hand.
        Assert.Equal("A003FF72EC", Convert.ToHexString(new D2184Message(0x72, []).ToBytes()));
        Assert.Equal("A004FF7400E9", Convert.ToHexString(new D2184Message(0x74, [0]).ToBytes()));
    }

    [Fact]
    public void Messages_are_found_among_pieces_and_noise()
    {
        var a = new D2184Message(0x89, [1, 2, 3]).ToBytes();
        var b = new D2184Message(0x72, [6, 9]).ToBytes();
        var bad = new D2184Message(0x89, [9, 9, 9]).ToBytes();
        bad[^1] ^= 1;
        var came = new List<byte>([0x00, 0x17, .. a, .. bad, .. b, .. a[..4]]);
        Assert.Equal([1, 2, 3], D2184Message.Take(came)!.Value.Data);
        Assert.Equal([6, 9], D2184Message.Take(came)!.Value.Data); // the spoiled one is skipped
        Assert.Null(D2184Message.Take(came));
        came.AddRange(a[4..]);
        Assert.Equal([1, 2, 3], D2184Message.Take(came)!.Value.Data);
        Assert.Empty(came);
    }

    [Theory]
    [InlineData("192.168.0.178:4001", "192.168.0.178:4001")]
    [InlineData(" 192.168.0.178 ", "192.168.0.178:4001")]
    [InlineData("10.1.2.3:5000", "10.1.2.3:5000")]
    [InlineData("com3", "COM3")]
    [InlineData("8.8.8.8:4001", null)] // not the shop's own network
    [InlineData("172.32.0.1", null)]
    [InlineData("192.168.0.300", null)]
    [InlineData("reader.example.com:4001", null)]
    [InlineData("COM0", null)]
    [InlineData("\\\\.\\COM3", null)]
    [InlineData("", null)]
    public void Only_an_address_on_the_own_network_or_a_serial_port_is_taken(string typed, string? kept) => Assert.Equal(kept, D2184Reader.CleanAddress(typed));
}

[Collection("shop")]
public class ReaderTests(Shop shop)
{
    private async Task<Guid> Add(PretendReader reader, string purpose, Guid? till = null, string antennas = "1", int power = 0) =>
        (Guid)(await (await shop.OwnerNow()).Post("/rfid/readers", Body(reader.Address, purpose, till, antennas, power))).Ok()["id"]!;
    private object Body(string address, string purpose = "stock", Guid? till = null, string antennas = "1", int power = 0, bool active = true) =>
        new { name = "D2184B " + Guid.NewGuid().ToString("N")[..5], storeId = shop.Lahore, purpose, tillId = till, active, address, antennas, power };
    private async Task<JsonNode> One(Guid id) => (await (await shop.OwnerNow()).Get("/rfid/readers")).Ok().Body!.AsArray().First(r => (Guid)r!["id"]! == id)!;
    private async Task Off(Guid id) => (await (await shop.OwnerNow()).Put($"/rfid/readers/{id}", Body("", active: false))).Ok();

    private static async Task Until(Func<Task<bool>> so, string what)
    {
        for (var i = 0; i < 300; i++) { if (await so()) return; await Task.Delay(50); }
        Assert.Fail("Waited too long for: " + what);
    }
    private Task Is(Guid id, string kind) => Until(async () => (string?)(await One(id))["state"]?["kind"] == kind, kind);
    private async Task<(long At, string[] Epcs)> Scan(Guid id, long? from)
    {
        var a = (await (await shop.OwnerNow()).Get($"/rfid/readers/{id}/reads{(from is null ? "" : "?from=" + from)}")).Ok();
        return ((long)a["at"]!, [.. a["reads"].AsArray().Select(r => (string)r!["epc"]!)]);
    }
    private async Task<string[]> Seen(Guid id) => (await Scan(id, 0)).Epcs;

    [Fact]
    public async Task What_the_reader_sees_reaches_the_stock_pages()
    {
        await using var reader = new PretendReader { Tags = [Shop.Epc(), Shop.Epc()], Garble = true, Antennas = [1, 3] };
        var id = await Add(reader, "stock", antennas: "3,1", power: 26);
        await Is(id, "on");
        await Until(async () => (await Seen(id)).Distinct().Count() == 2, "both tags");
        Assert.Equal(reader.Tags.Order(), (await Seen(id)).Distinct().Order());
        Assert.Equal(26, reader.Power);
        Assert.Contains("6.9", (string)(await One(id))["state"]!["text"]!);
        Assert.NotNull(await shop.Query<object>("SELECT LastSeenAt FROM RfidReaders WHERE Id = @id", ("@id", id)));
        await Off(id);
    }

    [Fact]
    public async Task Each_scan_finds_what_lies_there_and_nothing_from_before()
    {
        var (stays, lifted) = (Shop.Epc(), Shop.Epc());
        await using var reader = new PretendReader { Tags = [stays, lifted] };
        var id = await Add(reader, "stock");
        await Until(async () => (await Seen(id)).Length == 2, "both tags");
        reader.Tags = [stays];
        await Task.Delay(300); // the round that was going on
        shop.Clock.Forward(TimeSpan.FromSeconds(1));
        // Twice, because the second one used to find only tags that had been away in between.
        for (var i = 0; i < 2; i++)
        {
            var (at, none) = await Scan(id, null);
            Assert.Empty(none);
            await Until(async () => (await Scan(id, at)).Epcs.Length > 0, "the tag that stayed");
            await Task.Delay(200);
            Assert.Equal([stays], (await Scan(id, at)).Epcs);
            shop.Clock.Forward(TimeSpan.FromSeconds(1));
        }
        await Off(id);
        await (await shop.OwnerNow()).Get($"/rfid/readers/{id}/reads?from={long.MaxValue}").ContinueWith(a => a.Result.Ok());
    }

    [Fact]
    public async Task A_tag_shows_before_the_reader_has_been_round_them_all()
    {
        await using var reader = new PretendReader { Tags = [Shop.Epc()], Hold = new() };
        var id = await Add(reader, "stock");
        await Until(async () => (await Seen(id)).Length == 1, "the tag, while the round goes on");
        Assert.False(reader.Hold.Task.IsCompleted);
        var hold = reader.Hold;
        reader.Hold = null;
        hold.SetResult();
        await Is(id, "on");
        await Off(id);
    }

    [Fact]
    public async Task A_reader_at_a_till_puts_its_tags_on_that_till()
    {
        await using var reader = new PretendReader();
        var t = await shop.OpenTill();
        var id = await Add(reader, "till", t.Id);
        await Is(id, "on");
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        using var m = new HttpRequestMessage(HttpMethod.Get, "/api/till/reads");
        using var r = await t.Http.Http.SendAsync(m, HttpCompletionOption.ResponseHeadersRead, stop.Token);
        using var lines = new StreamReader(await r.Content.ReadAsStreamAsync(stop.Token));
        var tag = Shop.Epc();
        var waiting = Task.Run(async () => { while (await lines.ReadLineAsync(stop.Token) is { } l) if (l.StartsWith("data: ")) return (string?)JsonNode.Parse(l[6..])!["epc"]; return null; });
        while (!waiting.IsCompleted) { reader.Tags = [tag]; await Task.WhenAny(waiting, Task.Delay(300, stop.Token)); reader.Tags = []; shop.Clock.Forward(TimeSpan.FromSeconds(4)); }
        Assert.Equal(tag, await waiting);
        stop.Cancel();
        await Off(id);
    }

    [Fact]
    public async Task A_till_can_ask_what_lies_on_its_own_reader_now()
    {
        var (stays, lifted) = (Shop.Epc(), Shop.Epc());
        await using var reader = new PretendReader { Tags = [stays, lifted] };
        var t = await shop.OpenTill();
        var other = await shop.OpenTill();
        var id = await Add(reader, "till", t.Id);
        async Task<string[]> Now(Browser b) => [.. (await b.Get("/till/reads/now")).Ok()["epcs"].AsArray().Select(e => (string)e!)];
        await Until(async () => (await Now(t.Http)).Length == 2, "both tags");
        Assert.Equal(2, (await Now(t.Http)).Length); // as often as it is asked
        Assert.Empty(await Now(other.Http));
        Assert.Equal(0, (int)(await other.Http.Get("/till/reads/now")).Ok()["readers"]!);
        // The till without one can say where it is. Other tests may have readers in this store too.
        async Task<JsonNode> Reader(Browser b) => (await b.Get("/till/data")).Ok()["reader"]!;
        var (mine, none) = (await Reader(t.Http), await Reader(other.Http));
        Assert.Equal((1, null, 0), ((int)mine["here"]!, (string?)mine["problem"], mine["at"]!.AsArray().Count));
        Assert.Equal(0, (int)none["here"]!);
        Assert.Contains((string)(await t.Http.Get("/till/data")).Ok()["till"]!["name"]!, none["at"]!.AsArray().Select(x => (string)x!));
        reader.Tags = [stays];
        await Task.Delay(300); // the round that was going on
        shop.Clock.Forward(TimeSpan.FromSeconds(11));
        await Until(async () => (await Now(t.Http)).Length > 0, "the tag that stayed");
        Assert.Equal([stays], await Now(t.Http));
        await reader.DisposeAsync();
        await Until(async () => (string?)(await Reader(t.Http))["problem"] is not null, "the reader that is gone");
        await Off(id);
        Assert.Equal(0, (int)(await Reader(t.Http))["here"]!);
        (await shop.NewBrowser().Get("/till/reads/now")).Is(401, "till.unknown");
    }

    [Fact]
    public async Task Items_that_lie_there_when_the_till_opens_are_told_once()
    {
        await using var reader = new PretendReader { Tags = [Shop.Epc(), Shop.Epc()] };
        var t = await shop.OpenTill();
        var id = await Add(reader, "till", t.Id);
        await Until(async () => (await Seen(id)).Distinct().Count() == 2, "both tags");
        async Task<List<(long Seq, string Epc)>> Hear(int most, string? last, string query = "")
        {
            using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(most == 0 ? 1 : 10));
            using var m = new HttpRequestMessage(HttpMethod.Get, "/api/till/reads" + query);
            if (last is not null) m.Headers.Add("Last-Event-ID", last);
            using var r = await t.Http.Http.SendAsync(m, HttpCompletionOption.ResponseHeadersRead, stop.Token);
            using var lines = new StreamReader(await r.Content.ReadAsStreamAsync(stop.Token));
            var heard = new List<(long, string)>();
            var seq = 0L;
            try
            {
                while ((most == 0 || heard.Count < most) && await lines.ReadLineAsync(stop.Token) is { } l)
                    if (l.StartsWith("id: ")) seq = long.Parse(l[4..]); else if (l.StartsWith("data: ")) heard.Add((seq, (string)JsonNode.Parse(l[6..])!["epc"]!));
            }
            catch (OperationCanceledException) when (most == 0) { }
            return heard;
        }
        var first = await Hear(2, null);
        Assert.Equal(reader.Tags.Order(), first.Select(r => r.Epc).Order());
        // Back after a break in the line: what it heard before is not told again, or a deleted line would come back.
        Assert.Empty(await Hear(0, first[^1].Seq.ToString()));
        Assert.Empty(await Hear(0, null, $"?since={first[^1].Seq}"));
        Assert.Equal(first[^1].Epc, Assert.Single(await Hear(1, first[0].Seq.ToString())).Epc); // missed during the break
        Assert.Equal(2, (await Hear(2, "999999999")).Count); // a number from before the server was started again
        await Off(id);
    }

    [Fact]
    public async Task An_unplugged_reader_says_so_and_comes_back_by_itself()
    {
        await using var reader = new PretendReader();
        var id = await Add(reader, "stock");
        await Is(id, "on");
        await reader.Unplug();
        await Is(id, "problem");
        reader.PlugIn();
        reader.Tags = [Shop.Epc()];
        await Is(id, "on");
        await Until(async () => (await Seen(id)).Contains(reader.Tags[0]), "a tag after it came back");
        reader.Antennas = [];
        await Until(async () => ((string?)(await One(id))["state"]?["text"])?.Contains("no antenna") == true, "no antenna");
        await Off(id);
        Assert.Null((await One(id))["state"]);
    }

    [Fact]
    public async Task The_test_button_tells_what_answers()
    {
        var owner = await shop.OwnerNow();
        await using var reader = new PretendReader { Tags = [Shop.Epc(), Shop.Epc(), Shop.Epc()], Antennas = [1, 2] };
        var good = (await owner.Post("/rfid/readers/test", new { address = reader.Address })).Ok();
        Assert.True((bool)good["ok"]!);
        Assert.Equal(3, (int)good["tags"]!);
        Assert.Contains("Antennas connected: 1, 2", (string)good["text"]!);
        reader.OwnCheck = false; // measured, not believed
        Assert.Equal([1, 2], (await owner.Post("/rfid/readers/test", new { address = reader.Address })).Ok()["antennas"].AsArray().Select(a => (int)a!));
        Assert.Equal(0, reader.SentIntoNothing);
        await reader.Unplug();
        var gone = (await owner.Post("/rfid/readers/test", new { address = reader.Address })).Ok();
        Assert.False((bool)gone["ok"]!);
        Assert.Contains("Nothing answers", (string)gone["text"]!);
        (await owner.Post("/rfid/readers/test", new { address = "8.8.8.8:4001" })).Is(400, "reader.address");
        (await (await shop.Office("Supervisor", shop.Lahore)).Http.Post("/rfid/readers/test", new { address = reader.Address })).Is(403, "auth.denied");
    }

    [Fact]
    public async Task The_server_is_never_sent_to_an_address_outside_or_to_one_reader_twice()
    {
        var owner = await shop.OwnerNow();
        (await owner.Post("/rfid/readers", Body("8.8.8.8:4001"))).Is(400, "reader.address");
        (await owner.Post("/rfid/readers", Body("http://192.168.0.178:4001"))).Is(400, "reader.address");
        (await owner.Post("/rfid/readers", Body("192.168.0.178", antennas: "5"))).Is(400, "reader.antennas");
        (await owner.Post("/rfid/readers", Body("192.168.0.178", power: 40))).Is(400, "reader.power");
        await using var reader = new PretendReader();
        var id = await Add(reader, "stock");
        var twice = await owner.Post("/rfid/readers", Body(reader.Address));
        twice.Is(409, "reader.address");
        Assert.Contains("connected already", (string)twice.Body!["title"]!);
        Assert.Contains("at Lahore", (string)twice.Body!["title"]!);
        await Off(id);
    }
}
