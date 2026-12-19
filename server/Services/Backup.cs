using System.Data;
using System.Globalization;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Data.SqlClient;
using SmaRetail.Security;

namespace SmaRetail.Services;

/// <summary>Where the shop's database is, and the folder its backups go to.</summary>
public sealed record DatabasePlace(string Connection, string Backups)
{
    public string Name => new SqlConnectionStringBuilder(Connection).InitialCatalog;
    public string Server => new SqlConnectionStringBuilder(Connection).DataSource;

    /// <summary>A connection that is not tied to the shop's database, so the database itself can be made or replaced.</summary>
    public async Task<SqlConnection> OpenServer()
    {
        var c = new SqlConnection(new SqlConnectionStringBuilder(Connection) { InitialCatalog = "master", Pooling = false }.ToString());
        try { await c.OpenAsync(); return c; } catch { await c.DisposeAsync(); throw; }
    }

    /// <summary>After a restart of the computer SQL Server can need a moment longer than this program.</summary>
    public async Task WaitUntilUp(ILogger log, int tries = 20)
    {
        for (var i = 1; ; i++)
        {
            try { await using var c = await OpenServer(); return; }
            catch (SqlException e) when (i < tries)
            {
                if (i == 1) log.LogWarning("Waiting for SQL Server at {Server}. Check that its Windows service is running. {Problem}", Server, e.Message);
                await Task.Delay(TimeSpan.FromSeconds(3));
            }
        }
    }
}

public record BackupFile(string Name, DateTime At, long Bytes, bool Good);

/// <summary>Lets SQL Server copy the live database while tills keep selling, then has it read the copy to prove it is whole.</summary>
public sealed class BackupService(DatabasePlace where, TimeProvider clock, SettingsStore settings)
{
    private const string Good = ".ok";

    public List<BackupFile> List()
    {
        if (!Directory.Exists(where.Backups)) return [];
        return [.. new DirectoryInfo(where.Backups).GetFiles("smaretail-*.bak").OrderByDescending(f => f.Name)
            .Select(f => new BackupFile(f.Name, f.LastWriteTimeUtc, f.Length, File.Exists(f.FullName + Good)))];
    }

    public async Task<BackupFile> Make()
    {
        var name = $"smaretail-{Stamp(clock.GetUtcNow().UtcDateTime)}.bak";
        var path = Path.Combine(where.Backups, name);
        await using (var c = await where.OpenServer())
        {
            await Share(c, where.Backups);
            await Run(c, "BACKUP DATABASE @name TO DISK = @path WITH CHECKSUM, COPY_ONLY, FORMAT, INIT", ("@name", where.Name), ("@path", path));
            if (await Problem(c, path) is not null) throw new Refuse("backup.bad", "The backup was made but did not pass its check. Check the disk.", 500);
        }
        await File.WriteAllTextAsync(path + Good, "checked");

        var keep = (int)Math.Clamp(await settings.Number("backup.keep"), 3, 365);
        foreach (var old in List().Skip(keep)) { File.Delete(Path.Combine(where.Backups, old.Name)); File.Delete(Path.Combine(where.Backups, old.Name + Good)); }
        var f = new FileInfo(path);
        return new(name, f.LastWriteTimeUtc, f.Length, true);
    }

    /// <summary>
    /// Run with the server stopped: SmaRetail.Server --restore path\to\backup.bak
    /// The database that was there is kept under another name. Returns false, and says why, when nothing was changed.
    /// </summary>
    public static async Task<bool> Restore(string file, DatabasePlace where)
    {
        static bool No(string why) { Console.Error.WriteLine(why); return false; }
        if (!File.Exists(file)) return No($"There is no file at {file}");
        await using var c = await where.OpenServer();
        await Share(c, where.Backups);
        // SQL Server may read this folder only, so the backup is taken there first.
        var copy = Path.Combine(where.Backups, $"restoring-{Guid.NewGuid():N}.bak");
        File.Copy(file, copy);
        try
        {
            if (await Problem(c, copy) is { } bad) return No($"That backup is damaged: {bad}");
            if (await Run(c, "SELECT count(*) FROM sys.dm_exec_sessions WHERE database_id = DB_ID(@name)", ("@name", where.Name)) is > 0) return No("The database is in use. Stop the server first.");

            var stamp = Stamp(DateTime.UtcNow);
            var aside = $"{where.Name} before {stamp}";
            var replaces = await Run(c, "SELECT DB_ID(@name)", ("@name", where.Name)) is not (null or DBNull);
            if (replaces) await Run(c, $"ALTER DATABASE {Quote(where.Name)} MODIFY NAME = {Quote(aside)}");
            try
            {
                var folder = (string)(await Run(c, "SELECT CONVERT(nvarchar(400), SERVERPROPERTY('InstanceDefaultDataPath'))"))!;
                var moves = (await Parts(c, copy)).Select((p, n) => $"MOVE {Text(p.Name)} TO {Text(Path.Combine(folder, $"{where.Name} {stamp} {n}{(p.Kind == "L" ? ".ldf" : ".mdf")}"))}");
                await Run(c, $"RESTORE DATABASE {Quote(where.Name)} FROM DISK = {Text(copy)} WITH CHECKSUM, {string.Join(", ", moves)}");
            }
            catch (SqlException e)
            {
                if (replaces)
                {
                    await Run(c, $"IF DB_ID({Text(where.Name)}) IS NOT NULL DROP DATABASE {Quote(where.Name)}");
                    await Run(c, $"ALTER DATABASE {Quote(aside)} MODIFY NAME = {Quote(where.Name)}");
                }
                return No($"The backup could not be restored, and nothing was changed: {e.Message}");
            }
            Console.WriteLine(replaces ? $"Restored. The previous database was kept as \"{aside}\"." : "Restored.");
            return true;
        }
        finally { File.Delete(copy); }
    }

    /// <summary>Null when SQL Server can read the whole backup and every page in it is right.</summary>
    private static async Task<string?> Problem(SqlConnection c, string path)
    {
        try { await Run(c, "RESTORE VERIFYONLY FROM DISK = @path WITH CHECKSUM", ("@path", path)); return null; }
        catch (SqlException e) { return e.Message; }
    }

    private static async Task<List<(string Name, string Kind)>> Parts(SqlConnection c, string path)
    {
        await using var cmd = new SqlCommand("RESTORE FILELISTONLY FROM DISK = @path", c);
        cmd.Parameters.AddWithValue("@path", path);
        await using var r = await cmd.ExecuteReaderAsync();
        var parts = new List<(string, string)>();
        while (await r.ReadAsync()) parts.Add(((string)r["LogicalName"], (string)r["Type"]));
        return parts;
    }

    /// <summary>SQL Server writes backups itself, under its own Windows account. That account gets this one folder and nothing else.</summary>
    private static async Task Share(SqlConnection c, string folder)
    {
        Directory.CreateDirectory(folder);
        if (!OperatingSystem.IsWindows()) return;
        if (await Run(c, "SELECT TOP (1) service_account FROM sys.dm_server_services WHERE filename LIKE '%sqlservr.exe%'") is not string account) return;
        try
        {
            var d = new DirectoryInfo(folder);
            var rules = d.GetAccessControl();
            rules.AddAccessRule(new FileSystemAccessRule((SecurityIdentifier)new NTAccount(account).Translate(typeof(SecurityIdentifier)), FileSystemRights.Modify,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
            d.SetAccessControl(rules);
        }
        catch (IdentityNotMappedException) { } // such as LocalSystem, which can write here already
    }

    private static async Task<object?> Run(SqlConnection c, string sql, params (string Name, object Value)[] values)
    {
        await using var cmd = new SqlCommand(sql, c) { CommandTimeout = 0, CommandType = CommandType.Text };
        foreach (var (name, value) in values) cmd.Parameters.AddWithValue(name, value);
        return await cmd.ExecuteScalarAsync();
    }

    private static string Stamp(DateTime t) => t.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
    private static string Quote(string name) => "[" + name.Replace("]", "]]") + "]";
    private static string Text(string value) => "N'" + value.Replace("'", "''") + "'";
}

/// <summary>One backup a day, without anyone having to remember.</summary>
public sealed class NightlyBackup(IServiceScopeFactory scopes, TimeProvider clock, ILogger<NightlyBackup> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        try
        {
            while (true)
            {
                await Task.Delay(TimeSpan.FromMinutes(10), clock, stop);
                using var scope = scopes.CreateScope();
                var backups = scope.ServiceProvider.GetRequiredService<BackupService>();
                if (backups.List().FirstOrDefault() is { } last && clock.GetUtcNow().UtcDateTime - last.At < TimeSpan.FromHours(23)) continue;
                try { log.LogInformation("Daily backup made: {Name}", (await backups.Make()).Name); }
                catch (Exception e) when (e is not OperationCanceledException) { log.LogError(e, "The daily backup failed"); }
            }
        }
        catch (OperationCanceledException) { }
    }
}
