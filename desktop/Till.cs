// The till as a program of its own: a double-click opens it in its own window, without the browser's tabs and address.
// The pages come from the shop's program, and Microsoft Edge, which every Windows 10 and 11 has, draws them. This finds that program, starts it when it is on this computer,
// and keeps the till apart from the browser, so the office can be open there at the same time.
// Made by build-till.mjs with the C# compiler that comes with Windows, so it needs nothing installed.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("SMA Retail Till")]
[assembly: AssemblyProduct("SMA Retail V2")]
[assembly: AssemblyVersion("1.0.0.0")]

/// <summary>
/// A way to the shop's program on another computer. The window asks this computer, and what it asks goes on over an encrypted line, but only to the one computer whose certificate this app knows.
/// Nobody else on the network can use it: it listens to this computer only.
/// </summary>
sealed class Line
{
    readonly TcpListener _door;
    readonly string _code;
    public volatile string Host = "";
    public volatile int Port;

    public Line(int port, string code) { _door = new TcpListener(IPAddress.Loopback, port); _code = code; }

    public void Open()
    {
        _door.Start();
        Task.Run(async () => { while (true) { TcpClient c; try { c = await _door.AcceptTcpClientAsync(); } catch (Exception) { return; } var none = Task.Run(() => Carry(c)); } });
    }

    static async Task Reach(TcpClient to, string host, int port, int ms)
    {
        var go = to.ConnectAsync(host, port);
        if (await Task.WhenAny(go, Task.Delay(ms)) != go) { var none = go.ContinueWith(t => t.Exception); throw new TimeoutException(); }
        await go;
    }

    async Task<SslStream> Safe(TcpClient to, string host, int port, int ms)
    {
        await Reach(to, host, port, ms);
        to.NoDelay = true;
        var tls = new SslStream(to.GetStream(), false, (s, cert, chain, errors) => { using (var sha = SHA256.Create()) return cert != null && BitConverter.ToString(sha.ComputeHash(cert.GetRawCertData())).Replace("-", "") == _code; });
        await tls.AuthenticateAsClientAsync(host, null, SslProtocols.Tls12, false);
        return tls;
    }

    async Task Carry(TcpClient from)
    {
        try
        {
            using (from) using (var to = new TcpClient())
            {
                from.NoDelay = true;
                using (var tls = await Safe(to, Host, Port, 6000))
                {
                    var near = from.GetStream();
                    await Task.WhenAny(near.CopyToAsync(tls), tls.CopyToAsync(near));
                }
            }
        }
        catch (Exception) { } // the window sees that there is no answer, and the till works on without a connection
    }

    /// <summary>Null when the shop's program answers there, or else what is wrong.</summary>
    public async Task<string> Knock(string host, int port)
    {
        try { using (var to = new TcpClient()) using (await Safe(to, host, port, 4000)) return null; }
        catch (AuthenticationException) { return "Another computer answers at " + host + ", not the shop's. If the shop's program was moved to a new computer, this app has to be made again there."; }
        catch (Exception) { return "Nothing answers at " + host + ". Is the shop's computer on, and on the same network?"; }
    }
}

sealed class Window : Form
{
    const string Here = Shop.Here;
    readonly string _data, _more;
    readonly int _port;
    readonly Label _head = new Label(), _text = new Label();
    readonly TextBox _at = new TextBox();
    readonly Button _again = new Button(), _anyway = new Button();
    Line _line;

    string Kept { get { return Path.Combine(_data, "till.txt"); } }
    string Running { get { return Path.Combine(_data, "window.txt"); } }
    /// <summary>True on the computer that the shop's program runs on.</summary>
    static bool AtHome { get { return File.Exists(Path.Combine(Shop.Folder, "Start SMA Retail.cmd")); } }

    public Window(string data, int port, string more)
    {
        _data = data; _port = port; _more = more;
        Text = "SMA Retail Till"; Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleDimensions = new SizeF(96, 96); AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(470, 232); FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White; ForeColor = Color.FromArgb(32, 33, 36); Font = new Font("Segoe UI", 10f);
        _head.SetBounds(24, 22, 422, 32); _head.Font = new Font("Segoe UI Semibold", 14f);
        _text.SetBounds(24, 60, 422, 70); _text.ForeColor = Color.FromArgb(80, 84, 90);
        _at.SetBounds(24, 134, 422, 28);
        Look(_again, "Try again", 306, true); Look(_anyway, "Open without connection", 104, false); _anyway.Width = 194;
        Controls.AddRange(new Control[] { _head, _text, _at, _anyway, _again });
        AcceptButton = _again;
        _again.Click += async (s, e) => await Begin(_at.Visible ? _at.Text : null);
        _anyway.Click += async (s, e) => await Show(AtHome ? Here : null);
        Shown += async (s, e) => await Begin(null);
    }

    static void Look(Button b, string text, int x, bool main)
    {
        b.Text = text; b.SetBounds(x, 180, 140, 36); b.FlatStyle = FlatStyle.Flat; b.Cursor = Cursors.Hand;
        b.BackColor = main ? Color.FromArgb(10, 98, 196) : Color.White; b.ForeColor = main ? Color.White : Color.FromArgb(32, 33, 36); b.FlatAppearance.BorderColor = main ? b.BackColor : Color.FromArgb(200, 203, 208);
    }

    void Say(string head, string text, bool ask, bool anyway)
    {
        _head.Text = head; _text.Text = text; _again.Visible = ask; _at.Visible = ask && !AtHome; _anyway.Visible = anyway;
        if (_at.Visible) _at.Focus();
    }

    static async Task<bool> Answers()
    {
        try
        {
            var ask = (HttpWebRequest)WebRequest.Create(Here + "/till");
            ask.Proxy = null; ask.Timeout = 3000;
            var got = ask.GetResponseAsync();
            if (await Task.WhenAny(got, Task.Delay(3000)) != got) { ask.Abort(); return false; }
            using (var r = (HttpWebResponse)await got) using (var t = new StreamReader(r.GetResponseStream(), Encoding.UTF8)) return (await t.ReadToEndAsync()).Contains("SMA Retail");
        }
        catch (Exception) { return false; }
    }

    async Task Begin(string typed)
    {
        // The till was used before, so what it sold may still be waiting in it, and it can sell without a connection.
        var kept = File.Exists(Kept) ? File.ReadAllText(Kept).Trim() : "";
        if (AtHome)
        {
            Say("Opening the till…", "", false, false);
            if (!await Answers())
            {
                Say("SMA Retail is starting…", "The shop's program is starting on this computer. This takes about a minute.\r\nKeep its black window open while you work.", false, false);
                try { Process.Start(new ProcessStartInfo("cmd.exe", "/c \"\"" + Path.Combine(Shop.Folder, "Start SMA Retail.cmd") + "\" quiet\"") { WindowStyle = ProcessWindowStyle.Minimized }); } catch (Exception) { }
                var until = DateTime.UtcNow.AddSeconds(150);
                while (!await Answers())
                {
                    if (DateTime.UtcNow > until) { Say("SMA Retail did not start", "Look at the black window named SMA Retail. If there is an error in it, send a picture of it.", true, kept != ""); return; }
                    await Task.Delay(1000);
                }
            }
            await Show(Here);
            return;
        }
        var all = typed != null ? new[] { typed } : kept.StartsWith("https:") ? new[] { kept }.Concat(Shop.Addresses).Distinct().ToArray() : Shop.Addresses;
        Say("Connecting…", "To the shop's computer.", false, false);
        if (_line == null) _line = new Line(_port, Shop.Code);
        string why = null;
        foreach (var a in all)
        {
            Uri u;
            var plain = a.Trim().TrimEnd('/');
            if (plain.IndexOf("://", StringComparison.Ordinal) < 0) plain = "https://" + plain;
            if (!Uri.TryCreate(plain, UriKind.Absolute, out u) || u.Scheme != "https" || u.Host == "" || u.UserInfo != "") { why = why ?? "That is not an address. It looks like https://192.168.1.10:5443"; continue; }
            var port = plain.EndsWith(":" + u.Port) ? u.Port : 5443;
            var no = await _line.Knock(u.Host, port);
            if (no != null) { why = why ?? no; continue; }
            File.WriteAllText(Kept, "https://" + u.Host + ":" + port);
            await Show(null);
            return;
        }
        _at.Text = typed ?? all.FirstOrDefault() ?? "";
        Say("No connection", (why ?? "Type the address of the shop's computer.") + "\r\nAddress of the shop's computer:", true, kept != "");
    }

    /// <summary>Opens the till's window and stays until it is closed. Without an address it goes over the line to the other computer.</summary>
    async Task Show(string address)
    {
        Say("Opening the till…", "", false, false);
        if (address == null)
        {
            Uri u;
            if (_line == null) _line = new Line(_port, Shop.Code);
            if (_line.Host == "")
            {
                if (File.Exists(Kept) && Uri.TryCreate(File.ReadAllText(Kept).Trim(), UriKind.Absolute, out u)) { _line.Port = u.Port; _line.Host = u.Host; }
                try { _line.Open(); } catch (SocketException) { _line = null; Say("The till is open already", "Another user of this computer has the till open. Close it there first.", true, false); return; }
            }
            address = "http://localhost:" + _port;
        }
        else File.WriteAllText(Kept, address);
        var now = Program.Open(Running);
        if (now == null)
        {
            var with = Browser();
            if (with == null) { Say("Microsoft Edge is missing", "The till needs Microsoft Edge or Google Chrome on this computer. Install one of them, then open the till again.", true, false); return; }
            var box = Path.Combine(_data, "Window");
            Quiet(Path.Combine(box, "Default"));
            now = Process.Start(new ProcessStartInfo(with, "--app=" + address + "/till --user-data-dir=\"" + box + "\" --no-first-run --no-default-browser-check --disable-extensions --disable-sync --disable-background-mode " + _more) { UseShellExecute = false });
            File.WriteAllText(Running, now.Id + " " + now.StartTime.ToUniversalTime().Ticks);
        }
        else Program.ToFront(now);
        await Task.Delay(1500);
        ShowInTaskbar = false; Hide();
        await Task.Run(() => now.WaitForExit());
        try { File.Delete(Running); } catch (IOException) { }
        Close();
    }

    /// <summary>Several cashiers use one till, so the browser must not offer to keep their PINs.</summary>
    static void Quiet(string folder)
    {
        var file = Path.Combine(folder, "Preferences");
        if (File.Exists(file)) return;
        Directory.CreateDirectory(folder);
        File.WriteAllText(file, "{\"credentials_enable_service\":false,\"credentials_enable_autosignin\":false,\"profile\":{\"password_manager_enabled\":false},\"autofill\":{\"enabled\":false,\"profile_enabled\":false,\"credit_card_enabled\":false},\"translate\":{\"enabled\":false}}");
    }

    static string Browser()
    {
        foreach (var name in new[] { "msedge.exe", "chrome.exe" })
            foreach (var root in new[] { Registry.LocalMachine, Registry.CurrentUser })
                using (var k = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + name))
                {
                    var path = k == null ? null : k.GetValue(null) as string;
                    if (path != null && File.Exists(path = path.Trim('"'))) return path;
                }
        return null;
    }
}

static class Program
{
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr w);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr w, int how);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);

    /// <summary>The till's window that is open now, by the note that was left when it was opened.</summary>
    public static Process Open(string note)
    {
        try
        {
            var p = File.ReadAllText(note).Split(' ');
            var now = Process.GetProcessById(int.Parse(p[0]));
            return now.StartTime.ToUniversalTime().Ticks == long.Parse(p[1]) ? now : null;
        }
        catch (Exception) { return null; }
    }

    public static void ToFront(Process p)
    {
        p.Refresh();
        var w = p.MainWindowHandle;
        if (w == IntPtr.Zero) return;
        if (IsIconic(w)) ShowWindow(w, 9);
        SetForegroundWindow(w);
    }

    /// <summary>For trying it out: --data another folder to keep things in, --port another port, --more what else to tell the browser.</summary>
    [STAThread]
    static void Main(string[] args)
    {
        Func<string, string, string> said = (name, or) => { var i = Array.IndexOf(args, name); return i >= 0 && i + 1 < args.Length ? args[i + 1] : or; };
        var data = said("--data", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SMA Retail Till"));
        Directory.CreateDirectory(data);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool first;
        using (new Mutex(true, "SMA Retail Till " + data.ToLowerInvariant().Replace('\\', '/'), out first))
        {
            // A second double-click shows the window that is open. Two windows would be two carts on one till.
            if (!first) { var now = Open(Path.Combine(data, "window.txt")); if (now != null) ToFront(now); return; }
            Application.Run(new Window(data, int.Parse(said("--port", "5285")), said("--more", "--start-maximized")));
        }
    }
}
