using System.Globalization;
using Microsoft.Data.SqlClient;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using SmaRetail.Data;
using SmaRetail.Services;

namespace SmaRetail.Tools;

// Copies everything from the old database file (smaretail.db) into a new, empty SQL Server database, and then compares every row.
// The old file is only read. Stop the server first.
//   dotnet run -- <smaretail.db> "<SQL Server connection>"
internal static class Move
{
    private static async Task<int> Main(string[] args)
    {
        if (args.Length != 2) { Console.Error.WriteLine("Give the old database file and the connection to the new database."); return 2; }
        try { await Run(Path.GetFullPath(args[0]), args[1]); return 0; }
        catch (Exception e) { Console.Error.WriteLine("Nothing was lost: the old file is as it was. " + e); return 1; }
    }

    private sealed record Column(string Name, Type Type, bool Nullable, bool Missing);

    private static async Task Run(string file, string connection)
    {
        if (!File.Exists(file)) throw new FileNotFoundException("There is no such database file.", file);
        SQLitePCL.Batteries_V2.Init();
        var o = new DbContextOptionsBuilder<Db>();
        Db.Use(o, connection);
        await using var db = new Db(o.Options, new Versions());
        await db.Database.MigrateAsync();
        SqlConnection.ClearAllPools();
        if (await db.Users.AnyAsync() || await db.Stores.AnyAsync()) throw new InvalidOperationException("The new database is not empty.");

        await using var old = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = file, Mode = SqliteOpenMode.ReadOnly }.ToString());
        await old.OpenAsync();
        await using var now = new SqlConnection(connection);
        await now.OpenAsync();
        await using var whole = old.BeginTransaction(deferred: true); // one moment of the old database, whatever happens meanwhile

        var tables = db.Model.GetEntityTypes().Where(t => t.GetTableName() is not null).GroupBy(t => t.GetTableName()!).OrderBy(g => g.Key).ToList();
        var known = await Names(old, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__EF%'");
        if (known.Except(tables.Select(t => t.Key)).ToList() is { Count: > 0 } strange) throw new InvalidOperationException("The old database has tables this version does not know: " + string.Join(", ", strange));

        await using var tx = (SqlTransaction)await now.BeginTransactionAsync();
        var rowsInAll = 0;
        foreach (var t in tables)
        {
            if (!known.Contains(t.Key)) { Console.WriteLine($"{t.Key}: new, so empty"); continue; }
            var there = await Names(old, $"SELECT name FROM pragma_table_info('{t.Key}')");
            var at = StoreObjectIdentifier.Table(t.Key);
            var columns = t.SelectMany(e => e.GetProperties()).DistinctBy(p => p.GetColumnName(at)).Select(p =>
                new Column(p.GetColumnName(at)!, Nullable.GetUnderlyingType(p.GetProviderClrType() ?? p.ClrType) ?? p.GetProviderClrType() ?? p.ClrType, p.IsNullable, !there.Contains(p.GetColumnName(at)!))).ToList();
            if (there.Except(columns.Select(c => c.Name)).ToList() is { Count: > 0 } lost) throw new InvalidOperationException($"{t.Key} has columns this version does not know: {string.Join(", ", lost)}");

            var rows = await Read(old, t.Key, columns);
            using (var copy = new SqlBulkCopy(now, SqlBulkCopyOptions.KeepIdentity | SqlBulkCopyOptions.KeepNulls, tx) { DestinationTableName = $"[{t.Key}]", BulkCopyTimeout = 600 })
            {
                using var data = new System.Data.DataTable();
                foreach (var c in columns) { data.Columns.Add(c.Name, c.Type); copy.ColumnMappings.Add(c.Name, c.Name); }
                foreach (var r in rows) data.Rows.Add(r);
                await copy.WriteToServerAsync(data);
            }

            // Read back and compared, row by row.
            var kept = new List<string>();
            await using (var ask = new SqlCommand($"SELECT {string.Join(", ", columns.Select(c => $"[{c.Name}]"))} FROM [{t.Key}]", now, tx) { CommandTimeout = 600 })
            await using (var r = await ask.ExecuteReaderAsync())
                while (await r.ReadAsync()) { var x = new object[columns.Count]; r.GetValues(x); kept.Add(Text(x)); }
            var sent = rows.Select(Text).Order(StringComparer.Ordinal).ToList();
            kept.Sort(StringComparer.Ordinal);
            if (!sent.SequenceEqual(kept)) throw new InvalidOperationException($"{t.Key} is not the same after copying.");
            rowsInAll += rows.Count;
            var added = columns.Where(c => c.Missing).Select(c => c.Name).ToList();
            Console.WriteLine($"{t.Key}: {rows.Count} rows, all the same{(added.Count > 0 ? $" (new columns: {string.Join(", ", added)})" : "")}");
        }

        // Copying in bulk does not look at the links between tables. This does, for every row.
        foreach (var t in tables) { await using var check = new SqlCommand($"ALTER TABLE [{t.Key}] WITH CHECK CHECK CONSTRAINT ALL", now, tx) { CommandTimeout = 600 }; await check.ExecuteNonQueryAsync(); }
        await tx.CommitAsync();

        var (audited, broken) = await Audit.Verify(db);
        if (broken is not null) throw new InvalidOperationException($"The audit trail does not fit together at row {broken}.");
        Console.WriteLine($"Done: {rowsInAll} rows in {tables.Count} tables. The audit trail of {audited} rows is whole.");
    }

    private static async Task<List<string>> Names(SqliteConnection c, string sql)
    {
        await using var ask = c.CreateCommand();
        ask.CommandText = sql;
        await using var r = await ask.ExecuteReaderAsync();
        var names = new List<string>();
        while (await r.ReadAsync()) names.Add(r.GetString(0));
        return names;
    }

    private static async Task<List<object[]>> Read(SqliteConnection c, string table, List<Column> columns)
    {
        await using var ask = c.CreateCommand();
        ask.CommandText = $"SELECT {string.Join(", ", columns.Select(x => x.Missing ? "NULL" : $"\"{x.Name}\""))} FROM \"{table}\"";
        await using var r = await ask.ExecuteReaderAsync();
        var rows = new List<object[]>();
        while (await r.ReadAsync()) rows.Add([.. columns.Select((x, i) => x.Missing ? Fresh(table, x) : Value(r.GetValue(i), x, table))]);
        return rows;
    }

    /// <summary>What a column holds that the old database did not have.</summary>
    private static object Fresh(string table, Column c) => c.Nullable ? DBNull.Value
        : (table, c.Name) == ("RfidReaders", "Antennas") ? "1"
        : c.Type == typeof(string) ? "" : c.Type == typeof(DateTime) ? Started : Activator.CreateInstance(c.Type)!;
    private static readonly DateTime Started = new(DateTime.UtcNow.Ticks / TimeSpan.TicksPerSecond * TimeSpan.TicksPerSecond, DateTimeKind.Unspecified);

    private static object Value(object v, Column c, string table)
    {
        if (v is DBNull) return c.Nullable ? v : throw new InvalidDataException($"{table}.{c.Name} is empty where it must not be.");
        var text = CultureInfo.InvariantCulture;
        if (c.Type == typeof(string)) return (string)v;
        if (c.Type == typeof(Guid)) return Guid.Parse((string)v);
        if (c.Type == typeof(DateTime)) return DateTime.SpecifyKind(DateTime.Parse((string)v, text, DateTimeStyles.None), DateTimeKind.Unspecified);
        if (c.Type == typeof(DateOnly)) return DateOnly.ParseExact((string)v, "yyyy-MM-dd", text);
        if (c.Type == typeof(bool)) return (long)v != 0;
        if (c.Type == typeof(byte[])) return (byte[])v;
        if (c.Type == typeof(int) || c.Type == typeof(long) || c.Type == typeof(short) || c.Type == typeof(byte)) return Convert.ChangeType((long)v, c.Type, text);
        throw new NotSupportedException($"{table}.{c.Name} is a {c.Type.Name}, which this program does not copy.");
    }

    private static string Text(object[] row) => string.Join('\u001f', row.Select(v => v switch
    {
        DBNull => "\u0000",
        DateTime d => d.ToString(d.TimeOfDay == default ? "yyyy-MM-dd" : "O", CultureInfo.InvariantCulture)[..(d.TimeOfDay == default ? 10 : 27)],
        DateOnly d => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        byte[] b => Convert.ToHexString(b),
        IFormattable f => f.ToString(null, CultureInfo.InvariantCulture),
        _ => v.ToString(),
    }));
}
