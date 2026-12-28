using System.Globalization;
using System.IO.Ports;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;

namespace SmaRetail.Services;

// The D2184B is a fixed UHF reader with one to four antennas. It is spoken to over a network cable or a
// serial cable, in the same way: "UHF RFID Reader Serial Interface Protocol V3.1", which comes with the reader.

/// <summary>Something the person looking after the reader can act on.</summary>
public sealed class ReaderProblem(string message) : Exception(message);

/// <summary>One message: A0, its length, the reader's address, the command, the data and a checksum.</summary>
public readonly record struct D2184Message(byte Command, byte[] Data)
{
    public const byte Head = 0xA0, AnyReader = 0xFF;

    public byte[] ToBytes()
    {
        var bytes = new byte[Data.Length + 5];
        (bytes[0], bytes[1], bytes[2], bytes[3]) = (Head, (byte)(Data.Length + 3), AnyReader, Command);
        Data.CopyTo(bytes, 4);
        bytes[^1] = Check(bytes.AsSpan(0, bytes.Length - 1));
        return bytes;
    }

    public static byte Check(ReadOnlySpan<byte> bytes)
    {
        byte sum = 0;
        foreach (var b in bytes) sum += b;
        return (byte)(~sum + 1);
    }

    /// <summary>Takes the first whole message out of what has come in so far. Bytes that belong to no message are dropped.</summary>
    public static D2184Message? Take(List<byte> came)
    {
        while (came.Count > 0)
        {
            var start = came.IndexOf(Head);
            if (start != 0) { came.RemoveRange(0, start < 0 ? came.Count : start); continue; }
            if (came.Count < 2) return null;
            var length = came[1] + 2;
            if (length >= 5 && came.Count < length) return null;
            if (length < 5 || Check([.. came.Take(length - 1)]) != came[length - 1]) { came.RemoveAt(0); continue; } // an A0 that starts nothing
            var m = new D2184Message(came[3], [.. came.Skip(4).Take(length - 5)]);
            came.RemoveRange(0, length);
            return m;
        }
        return null;
    }
}

/// <summary>A connection to one reader. Not for two callers at a time: the reader answers one command after another.</summary>
public sealed partial class D2184Reader : IDisposable
{
    public const int DefaultPort = 4001;
    /// <summary>What a D2184B can be set to, in dBm, and the least it takes for a while only. Below that there is only the setting it keeps.</summary>
    public const int LeastPower = 3, MostPower = 33, LeastForNow = 20;
    private const byte Version = 0x72, WorkAntenna = 0x74, PowerForNow = 0x66, PowerForGood = 0x76, PowerNow = 0x77, ReadTags = 0x89, WriteOutput = 0x61, Beeper = 0x7A, FrequencyRegion = 0x79, ReturnLoss = 0x7E;
    private const byte Success = 0x10, NoAntenna = 0x22, NoTag = 0x36, NoSuchAntenna = 0x47;
    /// <summary>With less than this many dB nearly all of the signal comes back, so the socket is empty. A real reader gave 0 to 3 for empty sockets and 22 with its antenna.</summary>
    private const int EmptyBelow = 5;
    private static readonly TimeSpan ToConnect = TimeSpan.FromSeconds(5), ToAnswer = TimeSpan.FromSeconds(4);

    private readonly Stream _stream;
    private readonly IDisposable _port;
    private readonly List<byte> _came = [];
    private readonly byte[] _buffer = new byte[4096];
    private readonly Dictionary<int, (long At, bool There)> _sockets = [];
    private byte? _middle;
    private bool _knowsRegion;

    private D2184Reader(Stream stream, IDisposable port) => (_stream, _port) = (stream, port);
    public void Dispose() { _stream.Dispose(); _port.Dispose(); }

    /// <summary>"192.168.0.178:4001" for a network cable, "COM3" for a serial cable. Null when it is neither, or not on the shop's own network.</summary>
    public static string? CleanAddress(string? text)
    {
        var t = (text ?? "").Trim().ToUpperInvariant();
        if (SerialName().IsMatch(t)) return t;
        if (!NetworkName().IsMatch(t) || !IPEndPoint.TryParse(t, out var at) || !IsPrivate(at.Address)) return null;
        return $"{at.Address}:{(at.Port == 0 ? DefaultPort : at.Port)}";
    }

    public static bool IsPrivate(IPAddress a)
    {
        var b = a.GetAddressBytes();
        return b[0] is 10 or 127 || (b[0] == 172 && b[1] is >= 16 and <= 31) || (b[0] == 192 && b[1] == 168) || (b[0] == 169 && b[1] == 254);
    }

    public static async Task<D2184Reader> Connect(string address, CancellationToken stop)
    {
        if (SerialName().IsMatch(address))
        {
            var serial = new SerialPort(address, 115200, Parity.None, 8, StopBits.One);
            try { serial.Open(); return new(serial.BaseStream, serial); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException or PlatformNotSupportedException)
            {
                serial.Dispose();
                throw new ReaderProblem(e is UnauthorizedAccessException ? $"{address} is in use by another program. Close the reader's own demo program." : $"There is no {address} on this computer. Check the cable.");
            }
        }
        var at = IPEndPoint.Parse(address);
        var client = new TcpClient { NoDelay = true };
        try
        {
            await client.ConnectAsync(at, stop).AsTask().WaitAsync(ToConnect, stop);
            return new(client.GetStream(), client);
        }
        catch (Exception e) when (e is SocketException or TimeoutException)
        {
            client.Dispose();
            throw new ReaderProblem($"Nothing answers at {address}. Check that the reader is on, and that it and this computer are on the same network.");
        }
        catch { client.Dispose(); throw; }
    }

    /// <summary>Such as "6.9". Also the proof that it is this kind of reader that answers.</summary>
    public async Task<string> Firmware(CancellationToken stop)
    {
        await Send(Version, [], stop);
        var m = await Answer(Version, stop);
        return m.Data.Length == 2 ? $"{m.Data[0]}.{m.Data[1]}" : throw Refused(m);
    }

    /// <summary>How strongly it sends, 20 to 33 dBm, until it is switched off. The lasting setting wears the reader's memory.</summary>
    public async Task Power(int dbm, CancellationToken stop)
    {
        await Send(PowerForNow, [(byte)dbm], stop);
        if (await Answer(PowerForNow, stop) is { Data: not [Success] } m) throw Refused(m);
    }

    /// <summary>
    /// Gives each of these antennas its power for good, also under 20 dBm. The reader writes it into its lasting memory, which wears, so nothing is sent when it is set like that already.
    /// With <paramref name="always"/> it is sent anyway: a power that was set for a while hides what the reader keeps. False when the reader does not take it.
    /// </summary>
    public async Task<bool> KeepPower(IReadOnlyDictionary<int, int> dbm, bool always, CancellationToken stop)
    {
        if (await Powers(stop) is not { } was) return false;
        byte[] want = [.. was.Select((p, i) => (byte)dbm.GetValueOrDefault(i + 1, p))];
        if (!always && want.SequenceEqual(was)) return true;
        await Send(PowerForGood, want, stop);
        return await Answer(PowerForGood, stop) is { Data: [Success] } && await Powers(stop) is { } now && want.SequenceEqual(now);
    }

    /// <summary>The power of antennas 1 to 4. The reader says one number when all are the same.</summary>
    private async Task<byte[]?> Powers(CancellationToken stop)
    {
        await Send(PowerNow, [], stop);
        return (await Answer(PowerNow, stop)).Data switch { [<= MostPower and var one] => [one, one, one, one], { Length: 4 } each => each, _ => null };
    }

    /// <summary>When it beeps: 0 never, 1 after every round, 2 for every tag. The reader keeps this when it is switched off, so it is not sent more often than needed.</summary>
    public async Task Beep(int mode, CancellationToken stop)
    {
        await Send(Beeper, [(byte)mode], stop);
        if (await Answer(Beeper, stop) is { Data: not [Success] } m) throw Refused(m);
    }

    /// <summary>Switches one of its two outputs, 3 or 4, on or off. A siren or a lamp hangs on it, through a relay.</summary>
    public async Task Output(int number, bool on, CancellationToken stop)
    {
        await Send(WriteOutput, [(byte)number, (byte)(on ? 1 : 0)], stop);
        if (await Answer(WriteOutput, stop) is { Data: not [Success] } m) throw Refused(m);
    }

    /// <summary>
    /// Whether an antenna is plugged into a socket (1 to 4). It is measured, because a reader whose own check is off says nothing and sends into the empty socket.
    /// Remembered for a few seconds, so it takes no time away from reading.
    /// </summary>
    public async Task<bool> Plugged(int antenna, CancellationToken stop)
    {
        var now = Environment.TickCount64;
        if (_sockets.TryGetValue(antenna, out var known) && now - known.At < (known.There ? 10_000 : 3_000)) return known.There;
        var there = await Choose(antenna, stop) && !await Empty(stop);
        _sockets[antenna] = (now, there);
        return there;
    }

    private async Task<bool> Choose(int antenna, CancellationToken stop)
    {
        await Send(WorkAntenna, [(byte)(antenna - 1)], stop);
        var m = await Answer(WorkAntenna, stop);
        return m.Data is [Success] || (m.Data is [NoAntenna or NoSuchAntenna] ? false : throw Refused(m));
    }

    /// <summary>Asked twice, because another reader nearby can spoil one measurement. When it cannot be measured, the socket counts as used.</summary>
    private async Task<bool> Empty(CancellationToken stop)
    {
        if (!_knowsRegion)
        {
            await Send(FrequencyRegion, [], stop);
            // The three regions of the maker's table have a first and a last frequency. The antenna is measured in the middle.
            if ((await Answer(FrequencyRegion, stop)).Data is [1 or 2 or 3, var first, var last]) _middle = (byte)((first + last) / 2);
            _knowsRegion = true;
        }
        if (_middle is not { } frequency) return false;
        for (var i = 0; i < 2; i++)
        {
            await Send(ReturnLoss, [frequency], stop);
            if ((await Answer(ReturnLoss, stop)).Data is not [< EmptyBelow]) return false;
        }
        return true;
    }

    /// <summary>Reads every tag near one antenna (1 to 4) once. Null when nothing is connected to that antenna.</summary>
    /// <param name="heard">Told of each tag at once. With many tags at full power the whole round takes close to a second.</param>
    public async Task<List<ReadIn>?> Read(int antenna, CancellationToken stop, Action<string>? heard = null)
    {
        if (!await Plugged(antenna, stop) || !await Choose(antenna, stop)) return null;
        await Send(ReadTags, [1], stop);
        var reads = new List<ReadIn>();
        while (true)
        {
            var m = await Answer(ReadTags, stop);
            switch (m.Data.Length)
            {
                case 7 or 1 when m.Data.Length == 7 || m.Data[0] == NoTag: return reads; // the round is over
                case 1: return m.Data[0] == NoAntenna ? null : throw Refused(m);
                // Channel and antenna, two bytes about the tag, its EPC, and how strong the signal was.
                case > 4:
                    var epc = Convert.ToHexString(m.Data.AsSpan(3, m.Data.Length - 4));
                    reads.Add(new(epc, (m.Data[^1] & 0x7F) - 129));
                    heard?.Invoke(epc);
                    break;
            }
        }
    }

    private async Task Send(byte command, byte[] data, CancellationToken stop)
    {
        try { await _stream.WriteAsync(new D2184Message(command, data).ToBytes(), stop).AsTask().WaitAsync(ToAnswer, stop); }
        catch (Exception e) when (e is IOException or TimeoutException or InvalidOperationException) { throw Lost(); }
    }

    private async Task<D2184Message> Answer(byte command, CancellationToken stop)
    {
        while (true)
        {
            while (D2184Message.Take(_came) is { } m) if (m.Command == command) return m;
            int n;
            // A serial port does not always listen to "stop", so the wait itself has the time limit. Whoever gets an error closes the port.
            try { n = await _stream.ReadAsync(_buffer, stop).AsTask().WaitAsync(ToAnswer, stop); }
            catch (Exception e) when (e is IOException or TimeoutException or InvalidOperationException) { throw Lost(); }
            if (n == 0) throw Lost();
            _came.AddRange(_buffer.AsSpan(0, n));
        }
    }

    private static ReaderProblem Lost() => new("The reader stopped answering. Check its power and its cable.");
    private static ReaderProblem Refused(D2184Message m) => new(m.Data is not [var code] ? "The reader gave an answer that was not understood." : code switch
    {
        NoAntenna => "No antenna is connected.",
        0x48 => "The reader does not accept that power.",
        0x52 or 0x53 or 0x54 => "The reader's radio is not working. Switch it off and on.",
        _ => string.Create(CultureInfo.InvariantCulture, $"The reader reported error {code:X2}."),
    });

    [GeneratedRegex(@"^COM[1-9]\d{0,2}$")] private static partial Regex SerialName();
    [GeneratedRegex(@"^\d{1,3}(\.\d{1,3}){3}(:\d{1,5})?$")] private static partial Regex NetworkName();
}
