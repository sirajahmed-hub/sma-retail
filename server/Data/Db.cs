using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace SmaRetail.Data;

/// <summary>Counts changes so a till can ask "anything new?" without downloading everything.</summary>
public sealed class Versions
{
    private const int Remembered = 400;
    private long _catalog = DateTime.UtcNow.Ticks;
    private long _stock = DateTime.UtcNow.Ticks;
    private readonly Queue<(long Version, Guid[] Items)> _lately = new();
    public long Catalog => Interlocked.Read(ref _catalog);
    public long Stock => Interlocked.Read(ref _stock);
    public void BumpCatalog() => Interlocked.Increment(ref _catalog);

    private long _live = DateTime.UtcNow.Ticks;
    /// <summary>Goes up with every sale and every change to the stock, the items or the prices. An open office page asks for it, and fetches its figures again when it moved.</summary>
    public long Live => Interlocked.Read(ref _live);
    public void BumpLive() => Interlocked.Increment(ref _live);

    /// <summary>Says which items' stock changed, so a till with thousands of items fetches only those.</summary>
    public void BumpStock(IEnumerable<Guid> items)
    {
        lock (_lately)
        {
            _lately.Enqueue((Interlocked.Read(ref _stock) + 1, [.. items]));
            while (_lately.Count > Remembered) _lately.Dequeue();
            Interlocked.Increment(ref _stock);
        }
    }

    /// <summary>The items changed after this version, or null when that is too long ago to say.</summary>
    public HashSet<Guid>? StockSince(long version)
    {
        lock (_lately)
        {
            if (version > Stock || (version < Stock && (_lately.Count == 0 || _lately.Peek().Version > version + 1))) return null;
            return [.. _lately.Where(x => x.Version > version).SelectMany(x => x.Items)];
        }
    }
}

public class Db(DbContextOptions<Db> options, Versions versions) : DbContext(options)
{
    /// <summary>SQL Server 2016 or later. 130 is its level: nothing newer is ever asked of the database.</summary>
    public static void Use(DbContextOptionsBuilder o, string connection) => o.UseSqlServer(connection, s => s
        .UseCompatibilityLevel(130).UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery)
        .UseParameterizedCollectionMode(ParameterTranslationMode.Parameter)); // a list of thousands of EPCs goes as one value

    /// <summary>
    /// Starts a change. Changes take turns, across every program that uses this database, so two of them never read the same "before" figure.
    /// Reading never waits. The turn ends when the transaction does.
    /// </summary>
    public async Task<IDbContextTransaction> BeginWrite(CancellationToken stop = default)
    {
        var tx = await Database.BeginTransactionAsync(stop);
        try
        {
            await Database.ExecuteSqlRawAsync($"""
                DECLARE @turn int;
                EXEC @turn = sp_getapplock @Resource = 'SMA Retail change', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 25000;
                IF @turn < 0 BEGIN; THROW {Busy}, 'Another change is taking too long.', 1; END;
                """, stop);
            return tx;
        }
        catch { await tx.DisposeAsync(); throw; }
    }
    public const int Busy = 51000;

    public DbSet<Store> Stores => Set<Store>();
    public DbSet<Till> Tills => Set<Till>();
    public DbSet<Setting> Settings => Set<Setting>();
    public DbSet<Role> Roles => Set<Role>();
    public DbSet<User> Users => Set<User>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<Approval> Approvals => Set<Approval>();
    public DbSet<TimeEntry> TimeEntries => Set<TimeEntry>();
    public DbSet<AuditEntry> Audit => Set<AuditEntry>();
    public DbSet<Category> Categories => Set<Category>();
    public DbSet<TaxRate> TaxRates => Set<TaxRate>();
    public DbSet<Product> Products => Set<Product>();
    public DbSet<Variant> Variants => Set<Variant>();
    public DbSet<PriceChange> PriceChanges => Set<PriceChange>();
    public DbSet<BundleItem> BundleItems => Set<BundleItem>();
    public DbSet<Promotion> Promotions => Set<Promotion>();
    public DbSet<ItemSupplier> ItemSuppliers => Set<ItemSupplier>();
    public DbSet<CustomerOrder> CustomerOrders => Set<CustomerOrder>();
    public DbSet<Photo> Photos => Set<Photo>();
    public DbSet<StockMove> StockMoves => Set<StockMove>();
    public DbSet<StockLevel> StockLevels => Set<StockLevel>();
    public DbSet<Batch> Batches => Set<Batch>();
    public DbSet<StockCount> StockCounts => Set<StockCount>();
    public DbSet<StockCountLine> StockCountLines => Set<StockCountLine>();
    public DbSet<Transfer> Transfers => Set<Transfer>();
    public DbSet<TransferLine> TransferLines => Set<TransferLine>();
    public DbSet<Supplier> Suppliers => Set<Supplier>();
    public DbSet<PurchaseOrder> PurchaseOrders => Set<PurchaseOrder>();
    public DbSet<PurchaseOrderLine> PurchaseOrderLines => Set<PurchaseOrderLine>();
    public DbSet<SupplierEntry> SupplierEntries => Set<SupplierEntry>();
    public DbSet<Customer> Customers => Set<Customer>();
    public DbSet<CustomerEntry> CustomerEntries => Set<CustomerEntry>();
    public DbSet<Shift> Shifts => Set<Shift>();
    public DbSet<CashMove> CashMoves => Set<CashMove>();
    public DbSet<Sale> Sales => Set<Sale>();
    public DbSet<SaleLine> SaleLines => Set<SaleLine>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<InvoicePayment> InvoicePayments => Set<InvoicePayment>();
    public DbSet<RfidTag> RfidTags => Set<RfidTag>();
    public DbSet<RfidReader> RfidReaders => Set<RfidReader>();
    public DbSet<RfidAntenna> RfidAntennas => Set<RfidAntenna>();
    public DbSet<RfidAlert> RfidAlerts => Set<RfidAlert>();
    public DbSet<MoneyAccount> MoneyAccounts => Set<MoneyAccount>();
    public DbSet<MoneyEntry> MoneyEntries => Set<MoneyEntry>();

    protected override void ConfigureConventions(ModelConfigurationBuilder c) =>
        c.Properties<DateTime>().HaveConversion<UtcConverter>();

    private sealed class UtcConverter() : ValueConverter<DateTime, DateTime>(
        v => v.Kind == DateTimeKind.Local ? v.ToUniversalTime() : v,
        v => DateTime.SpecifyKind(v, DateTimeKind.Utc));

    /// <summary>The longest text in a column, with room to spare over what the pages accept. Columns not named here take any length.</summary>
    private static readonly Dictionary<string, int> Longest = new()
    {
        ["Name"] = 200, ["FirstName"] = 100, ["LastName"] = 120, ["FullName"] = 200, ["UserName"] = 60, ["Title"] = 60, ["Company"] = 200, ["Contact"] = 250, ["Code"] = 60, ["StaffCode"] = 20,
        ["City"] = 100, ["State"] = 100, ["Zip"] = 40, ["Country"] = 100, ["Phone"] = 60, ["Mobile"] = 60, ["Fax"] = 60, ["Email"] = 254, ["AccountNo"] = 60,
        ["Label"] = 100, ["Sku"] = 60, ["Barcode"] = 100, ["Bin"] = 60, ["Unit"] = 20, ["SubCategory"] = 100, ["Colour"] = 20, ["Epc"] = 96, ["Serial"] = 60,
        ["Kind"] = 20, ["Status"] = 20, ["Purpose"] = 20, ["Model"] = 20, ["Address"] = 400, ["Antennas"] = 20, ["Scope"] = 20, ["FromItem"] = 20, ["ServiceType"] = 20, ["CommissionType"] = 20, ["Method"] = 20, ["Card"] = 20,
        ["ReceiptNo"] = 60, ["Reference"] = 200, ["BatchNo"] = 60, ["Coupon"] = 60, ["TokenHash"] = 100, ["KeyHash"] = 100, ["EnrolCodeHash"] = 100, ["Hash"] = 100, ["Key"] = 60, ["Action"] = 60, ["Ip"] = 60,
    };

    /// <summary>Tables where the database itself refuses to change or delete what was written. The migration makes the triggers.</summary>
    public static readonly string[] Permanent = ["Audit", "StockMoves", "CashMoves", "CustomerEntries", "SupplierEntries", "MoneyEntries", "PriceChanges", "InvoicePayments", "Payments"];
    private static readonly string[] Guarded = [.. Permanent, "Sales", "SaleLines", "Shifts"];

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.UseCollation("Latin1_General_100_CI_AS_SC"); // "soap" finds "Soap", and Urdu names sort and compare as they should

        // Ids are made in code (tills make their own while offline), so EF must never assume
        // that a filled-in id means "already saved".
        foreach (var t in b.Model.GetEntityTypes().Where(t => typeof(Entity).IsAssignableFrom(t.ClrType)).ToList())
            b.Entity(t.ClrType).Property(nameof(Entity.Id)).ValueGeneratedNever();

        b.Entity<Setting>().HasKey(x => x.Key);
        b.Entity<StockLevel>().HasKey(x => new { x.StoreId, x.VariantId });
        b.Entity<RfidTag>().HasKey(x => x.Epc);
        b.Entity<Photo>().HasKey(x => x.OwnerId);

        b.Entity<Store>().HasIndex(x => x.Code).IsUnique();
        b.Entity<Till>().HasIndex(x => new { x.StoreId, x.Number }).IsUnique();
        b.Entity<Till>().HasIndex(x => x.TokenHash);
        b.Entity<Role>().HasIndex(x => x.Name).IsUnique();
        b.Entity<User>().HasIndex(x => x.UserName).IsUnique().HasFilter("[RemovedAt] IS NULL");
        b.Entity<User>().HasIndex(x => x.StaffCode).IsUnique().HasFilter("[RemovedAt] IS NULL");
        b.Entity<User>().HasOne(x => x.Role).WithMany().HasForeignKey(x => x.RoleId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Session>().HasIndex(x => x.TokenHash).IsUnique();
        b.Entity<Approval>().HasIndex(x => x.TokenHash).IsUnique();
        b.Entity<AuditEntry>().HasIndex(x => x.At);

        b.Entity<Product>().HasMany(x => x.Variants).WithOne(x => x.Product).HasForeignKey(x => x.ProductId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Product>().HasOne<Category>().WithMany().HasForeignKey(x => x.CategoryId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Product>().HasOne<TaxRate>().WithMany().HasForeignKey(x => x.TaxRateId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Variant>().HasIndex(x => x.Sku).IsUnique();
        b.Entity<Variant>().HasIndex(x => x.Barcode).IsUnique();
        b.Entity<Variant>().HasIndex(x => x.EpcNo).IsUnique().HasFilter("[EpcNo] > 0");
        b.Entity<PriceChange>().HasIndex(x => new { x.VariantId, x.At });

        b.Entity<StockMove>().HasIndex(x => new { x.VariantId, x.StoreId, x.At }).IncludeProperties(x => new { x.Kind, x.Qty }); // "how many came in, how many were sold" is asked for every row of a list
        b.Entity<StockMove>().HasIndex(x => x.At);
        b.Entity<Batch>().HasIndex(x => new { x.StoreId, x.VariantId, x.Expires });
        b.Entity<StockCount>().HasMany(x => x.Lines).WithOne().HasForeignKey(x => x.StockCountId);
        b.Entity<Transfer>().HasMany(x => x.Lines).WithOne().HasForeignKey(x => x.TransferId);
        b.Entity<Transfer>().HasIndex(x => x.Number).IsUnique();

        b.Entity<Supplier>().HasIndex(x => x.Code).IsUnique();
        b.Entity<PurchaseOrder>().HasMany(x => x.Lines).WithOne().HasForeignKey(x => x.PurchaseOrderId);
        b.Entity<PurchaseOrder>().HasOne<Supplier>().WithMany().HasForeignKey(x => x.SupplierId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<PurchaseOrder>().HasIndex(x => x.Number).IsUnique();
        // The same supplier invoice can never be entered twice.
        b.Entity<SupplierEntry>().HasIndex(x => new { x.SupplierId, x.Reference }).IsUnique().HasFilter("[Kind] = 'bill'");

        b.Entity<ItemSupplier>().HasIndex(x => new { x.ProductId, x.SupplierId }).IsUnique();
        b.Entity<ItemSupplier>().HasOne<Product>().WithMany().HasForeignKey(x => x.ProductId);
        b.Entity<ItemSupplier>().HasOne<Supplier>().WithMany().HasForeignKey(x => x.SupplierId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<CustomerOrder>().HasIndex(x => x.Number).IsUnique();
        b.Entity<CustomerOrder>().HasIndex(x => new { x.StoreId, x.Status });

        b.Entity<Customer>().HasIndex(x => x.Number).IsUnique();
        b.Entity<Customer>().HasIndex(x => x.AccountNo).IsUnique().HasFilter("[AccountNo] <> ''");
        b.Entity<CustomerEntry>().HasIndex(x => new { x.CustomerId, x.At });

        b.Entity<Shift>().HasIndex(x => new { x.TillId, x.OpenedAt });
        b.Entity<CashMove>().HasIndex(x => x.ShiftId);
        b.Entity<Sale>().HasMany(x => x.Lines).WithOne().HasForeignKey(x => x.SaleId);
        b.Entity<Sale>().HasMany(x => x.Payments).WithOne().HasForeignKey(x => x.SaleId);
        b.Entity<Sale>().HasIndex(x => x.ReceiptNo).IsUnique();
        b.Entity<Sale>().HasIndex(x => new { x.StoreId, x.BusinessDate });
        b.Entity<Sale>().HasIndex(x => x.ShiftId);
        b.Entity<Sale>().HasIndex(x => x.CustomerId);
        b.Entity<Sale>().HasIndex(x => x.SoldAt).HasFilter("[OnAccount] > 0");
        b.Entity<SaleLine>().HasIndex(x => x.VariantId);
        b.Entity<InvoicePayment>().HasIndex(x => x.SaleId);

        b.Entity<RfidTag>().HasIndex(x => new { x.StoreId, x.Status });
        b.Entity<RfidTag>().HasIndex(x => new { x.VariantId, x.StoreId, x.Status }); // sold pieces pile up, and only those in stock are asked for
        b.Entity<RfidTag>().HasIndex(x => x.SaleId);
        b.Entity<RfidTag>().HasIndex(x => x.MoveId);
        b.Entity<RfidTag>().Property(x => x.Flag).HasComputedColumnSql("CASE WHEN [Status] = 'sold' THEN 2 WHEN [Status] IN ('in-stock', 'missing') AND [PickedAt] IS NOT NULL THEN 0 WHEN [Status] = 'in-stock' THEN 1 END", stored: true);
        b.Entity<RfidTag>().HasIndex(x => new { x.VariantId, x.Serial }).IsUnique().HasFilter("[Serial] <> ''");
        b.Entity<RfidReader>().HasIndex(x => x.KeyHash).IsUnique();
        b.Entity<RfidAntenna>().HasIndex(x => new { x.ReaderId, x.Number }).IsUnique();
        b.Entity<RfidAntenna>().HasIndex(x => x.TillId);
        b.Entity<RfidAntenna>().HasOne<RfidReader>().WithMany().HasForeignKey(x => x.ReaderId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<RfidAlert>().HasIndex(x => new { x.StoreId, x.At });
        b.Entity<MoneyEntry>().HasIndex(x => new { x.StoreId, x.Date });

        foreach (var t in b.Model.GetEntityTypes().ToList())
        {
            foreach (var p in t.GetProperties()) if (p.ClrType == typeof(string) && Longest.TryGetValue(p.Name, out var most)) p.SetMaxLength(most);
            // EF writes to a table with triggers in a different way, so it has to know.
            if (t.GetTableName() is { } table && Guarded.Contains(table)) b.Entity(t.ClrType).ToTable(x => x.HasTrigger(table + "_permanent"));
        }
    }

    private bool _catalog, _live;
    private readonly HashSet<Guid> _stock = [];
    /// <summary>What changes all day long but is never sent to a till: no reason for every till to fetch every price again.</summary>
    private static readonly HashSet<string> NotForTills =
    [
        nameof(Customer.Balance), nameof(Customer.Points), nameof(Customer.LastPurchase), nameof(Customer.LastMailing), nameof(Customer.CreditLimit),
        nameof(Variant.Cost), nameof(Variant.EpcNo), nameof(Variant.EpcLast), nameof(Variant.ReorderPoint), nameof(Variant.ReorderQty), nameof(Variant.BaseStock), nameof(Variant.UpdatedAt), nameof(Variant.Flagged), nameof(Customer.Notes),
    ];

    /// <summary>Tells the tills there is something new. Called only once the change is committed,
    /// so a till can never read old data under a new version number.</summary>
    public void Announce()
    {
        if (_catalog) versions.BumpCatalog();
        if (_stock.Count > 0) versions.BumpStock(_stock);
        if (_catalog || _live) versions.BumpLive();
        _catalog = _live = false;
        _stock.Clear();
    }

    public override int SaveChanges(bool acceptAll)
    {
        Guard();
        var n = base.SaveChanges(acceptAll);
        if (Database.CurrentTransaction is null) Announce();
        return n;
    }

    public override async Task<int> SaveChangesAsync(bool acceptAll, CancellationToken ct = default)
    {
        Guard();
        var n = await base.SaveChangesAsync(acceptAll, ct);
        if (Database.CurrentTransaction is null) Announce();
        return n;
    }

    private void Guard()
    {
        foreach (var e in ChangeTracker.Entries())
        {
            if (e.State is EntityState.Unchanged or EntityState.Detached) continue;
            if (e.Entity is IAppendOnly && (e.State is EntityState.Modified or EntityState.Deleted))
                throw new InvalidOperationException($"{e.Entity.GetType().Name} rows are permanent. Write a correcting row instead.");
            if (e.Entity is Till && e.State == EntityState.Modified) continue; // last-seen updates
            if (e.Entity is ITillData && !(e.Entity is Customer or Variant && e.State == EntityState.Modified && e.Properties.All(p => !p.IsModified || NotForTills.Contains(p.Metadata.Name)))) _catalog = true;
            if (e.Entity is StockLevel level) { _stock.Add(level.VariantId); _live = true; }
            if (e.Entity is Sale or RfidAlert) _live = true;
            if (e.Entity is RfidTag tag)
            {
                if (tag.Status is not ("in-stock" or "missing")) tag.PickedAt = null; // paid for, sent away or taken off: nobody is walking around with it
                _stock.Add(tag.VariantId);
                // A reader sees the same tags over and over. That alone changes no figure.
                if (e.State != EntityState.Modified || e.Property(nameof(RfidTag.Status)).IsModified || e.Property(nameof(RfidTag.PickedAt)).IsModified || e.Property(nameof(RfidTag.StoreId)).IsModified || e.Property(nameof(RfidTag.VariantId)).IsModified) _live = true;
                if (e.State == EntityState.Modified) _stock.Add((Guid)e.OriginalValues[nameof(RfidTag.VariantId)]!); // a retired tag can move to another item
            }
        }
    }
}
