namespace SmaRetail.Data;

// Units used everywhere in this system:
//   money     = whole paisa (1 rupee = 100), stored as long. Never floating point.
//   quantity  = thousandths (1 piece = 1000, 250 g of a kg item = 250), stored as long.
//   percent   = basis points (18% = 1800), stored as int.
//   times     = UTC. A sale also stores the store's own business date.

public abstract class Entity
{
    public Guid Id { get; set; } = Guid.CreateVersion7();
}

/// <summary>Rows of these types are never changed or deleted once written. Db enforces it.</summary>
public interface IAppendOnly;

/// <summary>A change to these types must reach the tills.</summary>
public interface ITillData;

// ---------- organisation ----------

public class Store : Entity, ITillData
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string Address { get; set; } = "";
    public string Address2 { get; set; } = "";
    public string City { get; set; } = "";
    public string State { get; set; } = "";
    public string Zip { get; set; } = "";
    public string Country { get; set; } = "";
    public string Phone { get; set; } = "";
    public string Fax { get; set; } = "";
    public string TaxNumber { get; set; } = "";
    public string TimeZone { get; set; } = "";
    public string Currency { get; set; } = "Rs";
    public bool PricesIncludeTax { get; set; } = true;
    /// <summary>Cash totals are rounded to this many paisa. 100 = whole rupees.</summary>
    public long CashRounding { get; set; } = 100;
    public string ReceiptFooter { get; set; } = "";
    public bool Active { get; set; } = true;
}

public class Till : Entity, ITillData
{
    public Guid StoreId { get; set; }
    public int Number { get; set; }
    public string Name { get; set; } = "";
    public string? EnrolCodeHash { get; set; }
    public DateTime? EnrolCodeExpires { get; set; }
    public string? TokenHash { get; set; }
    public DateTime? EnrolledAt { get; set; }
    public DateTime? LastSeenAt { get; set; }
    public DateTime? LastSaleAt { get; set; }
    public long LastReceiptSeq { get; set; }
    public bool Retired { get; set; }
}

public class Setting
{
    public string Key { get; set; } = "";
    public string Value { get; set; } = "";
}

// ---------- people and access ----------

public class Role : Entity
{
    public string Name { get; set; } = "";
    public string Permissions { get; set; } = "";
    public bool RequireTwoFactor { get; set; }
    public bool BuiltIn { get; set; }
    public HashSet<string> PermissionSet() => [.. Permissions.Split(',', StringSplitOptions.RemoveEmptyEntries)];
}

public class User : Entity
{
    public string UserName { get; set; } = "";
    public string FullName { get; set; } = "";
    public string Phone { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public string StaffCode { get; set; } = "";
    public string? PinHash { get; set; }
    public Guid RoleId { get; set; }
    public Role? Role { get; set; }
    /// <summary>Null means every store.</summary>
    public Guid? StoreId { get; set; }
    public bool Active { get; set; } = true;
    public bool MustChangePassword { get; set; }
    public int FailedCount { get; set; }
    public DateTime? LockedUntil { get; set; }
    public string? TotpSecret { get; set; }
    public bool TotpEnabled { get; set; }
    public long TotpLastStep { get; set; }
    public string RecoveryHashes { get; set; } = "";
    public DateTime? LastSignInAt { get; set; }
    /// <summary>When someone was removed. The row stays, because receipts and records point at it, but nobody can sign in with it, and its user name and staff number are free again.</summary>
    public DateTime? RemovedAt { get; set; }
}

public class Session : Entity
{
    public string TokenHash { get; set; } = "";
    public Guid UserId { get; set; }
    /// <summary>"office" (password) or "till" (PIN on an enrolled till).</summary>
    public string Kind { get; set; } = "office";
    public Guid? TillId { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime LastUsedAt { get; set; }
    public DateTime ExpiresAt { get; set; }
    public string Ip { get; set; } = "";
}

/// <summary>A supervisor's one-time permission for one action on one till.</summary>
public class Approval : Entity
{
    public string TokenHash { get; set; } = "";
    public Guid TillId { get; set; }
    public Guid UserId { get; set; }
    public string Permission { get; set; } = "";
    public DateTime ExpiresAt { get; set; }
    public bool Used { get; set; }
}

/// <summary>When someone came and went. No page shows or fills this any more; the table stays for what a shop has already recorded.</summary>
public class TimeEntry : Entity
{
    public Guid UserId { get; set; }
    public Guid StoreId { get; set; }
    public DateTime InAt { get; set; }
    public DateTime? OutAt { get; set; }
}

public class AuditEntry : IAppendOnly
{
    public long Id { get; set; }
    public DateTime At { get; set; }
    public Guid? UserId { get; set; }
    public string UserName { get; set; } = "";
    public Guid? StoreId { get; set; }
    public string Action { get; set; } = "";
    public string Subject { get; set; } = "";
    public string Detail { get; set; } = "";
    public string Ip { get; set; } = "";
    /// <summary>Hash of this row and the previous row's hash, so an edited or missing row shows.</summary>
    public string Hash { get; set; } = "";
}

// ---------- products ----------

public class Category : Entity, ITillData
{
    public string Name { get; set; } = "";
    public string Colour { get; set; } = "#3f6f8f";
}

public class TaxRate : Entity, ITillData
{
    public string Name { get; set; } = "";
    public int RateBp { get; set; }
    /// <summary>Tax 1 or Tax 2. A customer can be free of either one.</summary>
    public int Number { get; set; } = 1;
    public bool Active { get; set; } = true;
}

public class Product : Entity, ITillData
{
    public string Name { get; set; } = "";
    public Guid CategoryId { get; set; }
    /// <summary>Required. "No tax" must be chosen on purpose, as a 0% rate.</summary>
    public Guid TaxRateId { get; set; }
    public Guid? SupplierId { get; set; }
    /// <summary>"standard", "bundle" (a kit) or "service", which has no stock to count: repairs, delivery, special orders.</summary>
    public string Kind { get; set; } = "standard";
    public string Unit { get; set; } = "pc";
    public bool SoldByWeight { get; set; }
    public bool TrackExpiry { get; set; }
    public bool TrackRfid { get; set; }
    /// <summary>Each piece has the maker's serial number, and the till asks which one is sold.</summary>
    public bool Serialized { get; set; }
    /// <summary>What staff can tell a customer who asks. Shown at the till.</summary>
    public string Notes { get; set; } = "";
    /// <summary>A second way to divide the goods, beside the department: an author, a brand, a season. (CATEGORY)</summary>
    public string SubCategory { get; set; } = "";
    /// <summary>For Kind "service": "service", "shipping", "rental", "admission" or "non-stock". None of them has stock. (ITEMTYPE)</summary>
    public string ServiceType { get; set; } = "";
    /// <summary>Shown to the cashier when the item is sold, such as "Ask for ID". (SALESMSG)</summary>
    public string SaleMessage { get; set; } = "";
    /// <summary>Printed under the item on the receipt, such as "Keep in the fridge". (INVOICEMSG)</summary>
    public string ReceiptMessage { get; set; } = "";
    public bool Active { get; set; } = true;
    public List<Variant> Variants { get; set; } = [];
}

/// <summary>What is actually sold and stocked: one size and colour of a product.</summary>
public class Variant : Entity, ITillData
{
    public Guid ProductId { get; set; }
    public Product? Product { get; set; }
    public string Label { get; set; } = "";
    public string Sku { get; set; } = "";
    public string? Barcode { get; set; }
    public long Price { get; set; }
    /// <summary>The prices for Level 2, 3 and 4. 0 means this item has no such price, and the regular one is used.</summary>
    public long Price2 { get; set; }
    public long Price3 { get; set; }
    public long Price4 { get; set; }
    public long LevelPrice(int level) => level switch { 2 => Price2, 3 => Price3, 4 => Price4, _ => Price };
    /// <summary>How many must be bought at once to get the Level 2, 3 and 4 price. 0 means never by quantity alone.</summary>
    public long Break2 { get; set; }
    public long Break3 { get; set; }
    public long Break4 { get; set; }
    public long Cost { get; set; }
    public long ReorderPoint { get; set; }
    public long ReorderQty { get; set; }
    public bool Active { get; set; } = true;
    /// <summary>Where it is kept, such as "Aisle B, shelf 2".</summary>
    public string Bin { get; set; } = "";
    /// <summary>The shelf quantity to fill up to when no reorder quantity is set. (BASTOCK)</summary>
    public long BaseStock { get; set; }
    /// <summary>How many are in a case, when this is the case. (PKG)</summary>
    public long CaseQty { get; set; }
    /// <summary>The case this one comes out of. When the shelf is empty, a sale opens a case. (PARENT)</summary>
    public Guid? CaseId { get; set; }
    /// <summary>What to offer when this is out of stock. (SUBCODE)</summary>
    public Guid? SubstituteId { get; set; }
    /// <summary>What to offer along with it, such as batteries. (TAGALONG)</summary>
    public Guid? TagAlongId { get; set; }
    public long ShipWeight { get; set; }
    /// <summary>"" for none, "fixed" for an amount on each, "price" or "profit" for a percentage. (COMMTYPE)</summary>
    public string CommissionType { get; set; } = "";
    /// <summary>Paisa for "fixed", otherwise hundredths of a percent.</summary>
    public long Commission { get; set; }
    /// <summary>The most that is paid for one of these. 0 means no limit. (MAXCOMM)</summary>
    public long MaxCommission { get; set; }
    public DateTime? UpdatedAt { get; set; } // LASTUPD
    /// <summary>The tick in front of the row: chosen for printing, labels or orders. (PRTFLAG)</summary>
    public bool Flagged { get; set; }
    /// <summary>This item's own number inside the EPCs made for it. 0 until the first one is made.</summary>
    public int EpcNo { get; set; }
    /// <summary>The last piece number given out for this item. It only goes up, so no EPC is ever made twice.</summary>
    public long EpcLast { get; set; }
}

public class PriceChange : Entity, IAppendOnly
{
    public Guid VariantId { get; set; }
    /// <summary>1 is the regular price.</summary>
    public int Level { get; set; } = 1;
    public long Price { get; set; }
    public DateTime At { get; set; }
    public Guid? UserId { get; set; }
}

public class BundleItem : Entity, ITillData
{
    public Guid BundleVariantId { get; set; }
    public Guid ComponentVariantId { get; set; }
    public long Qty { get; set; }
}

public class Promotion : Entity, ITillData
{
    public string Name { get; set; } = "";
    /// <summary>"percent", "amount" (off each unit), "bxgy" or "spend".</summary>
    public string Kind { get; set; } = "percent";
    /// <summary>"all", "category" or "variant".</summary>
    public string Scope { get; set; } = "all";
    public Guid? ScopeId { get; set; }
    public int PercentBp { get; set; }
    public long Amount { get; set; }
    public int BuyQty { get; set; }
    public int GetQty { get; set; }
    public long MinSpend { get; set; }
    public string? Coupon { get; set; }
    public DateOnly? FromDate { get; set; }
    public DateOnly? ToDate { get; set; }
    /// <summary>Bit 0 = Sunday ... bit 6 = Saturday. 127 = every day.</summary>
    public int Days { get; set; } = 127;
    public Guid? StoreId { get; set; }
    public bool Active { get; set; } = true;
    /// <summary>"sale" or "bonus" when it was set in the item's own window: sale pricing (SALESTART, SALEEND, SALEPRICE) and bonus pricing (BONUSBUY, BONUSGET).</summary>
    public string FromItem { get; set; } = "";
}

// ---------- stock ----------

/// <summary>The stock ledger. On-hand is always the sum of these rows.</summary>
public class StockMove : Entity, IAppendOnly
{
    public Guid StoreId { get; set; }
    public Guid VariantId { get; set; }
    public long Qty { get; set; }
    public long UnitCost { get; set; }
    /// <summary>opening, sale, return, void, received, adjust, count, transfer-out, transfer-in.</summary>
    public string Kind { get; set; } = "";
    public Guid? RefId { get; set; }
    public string Note { get; set; } = "";
    public DateTime At { get; set; }
    public Guid? UserId { get; set; }
}

/// <summary>Running result of the stock ledger, kept for speed.</summary>
public class StockLevel
{
    public Guid StoreId { get; set; }
    public Guid VariantId { get; set; }
    public long OnHand { get; set; }
    public long AvgCost { get; set; }
}

public class Batch : Entity
{
    public Guid StoreId { get; set; }
    public Guid VariantId { get; set; }
    public string BatchNo { get; set; } = "";
    public DateOnly Expires { get; set; }
    public long Remaining { get; set; }
}

public class StockCount : Entity
{
    public Guid StoreId { get; set; }
    public string Name { get; set; } = "";
    public string Status { get; set; } = "open";
    public DateTime StartedAt { get; set; }
    public Guid StartedBy { get; set; }
    public DateTime? PostedAt { get; set; }
    public List<StockCountLine> Lines { get; set; } = [];
}

public class StockCountLine : Entity
{
    public Guid StockCountId { get; set; }
    public Guid VariantId { get; set; }
    public long Expected { get; set; }
    public long? Counted { get; set; }
    /// <summary>Tags read during an RFID count, separated by commas.</summary>
    public string Epcs { get; set; } = "";
}

public class Transfer : Entity
{
    public long Number { get; set; }
    public Guid FromStoreId { get; set; }
    public Guid ToStoreId { get; set; }
    public string Status { get; set; } = "sent";
    public DateTime SentAt { get; set; }
    public Guid SentBy { get; set; }
    public DateTime? ReceivedAt { get; set; }
    public List<TransferLine> Lines { get; set; } = [];
}

public class TransferLine : Entity
{
    public Guid TransferId { get; set; }
    public Guid VariantId { get; set; }
    public long Qty { get; set; }
    public long? ReceivedQty { get; set; }
    public long UnitCost { get; set; }
    /// <summary>The RFID tags that travel with these items.</summary>
    public string Epcs { get; set; } = "";
    /// <summary>The batches that travel with these items: number|expiry|quantity, one per line.</summary>
    public string Batches { get; set; } = "";
}

// ---------- purchasing ----------

public class Supplier : Party
{
    public string Code { get; set; } = "";
    /// <summary>The person to ask for: first and last name together.</summary>
    public string Contact { get; set; } = "";
}

/// <summary>The suppliers of an item, in order of preference. The first one is also the item's own SupplierId. (SUPLIST)</summary>
public class ItemSupplier : Entity
{
    public Guid ProductId { get; set; }
    public Guid SupplierId { get; set; }
    /// <summary>1 is the first choice.</summary>
    public int Rank { get; set; }
    /// <summary>The supplier's own code for it, printed on orders. (REORDERNO)</summary>
    public string Code { get; set; } = "";
    public long Cost { get; set; }
}

public class PurchaseOrder : Entity
{
    public long Number { get; set; }
    public Guid StoreId { get; set; }
    public Guid SupplierId { get; set; }
    /// <summary>draft, ordered, part-received, received or cancelled.</summary>
    public string Status { get; set; } = "draft";
    public DateTime CreatedAt { get; set; }
    public Guid CreatedBy { get; set; }
    public DateOnly? Expected { get; set; }
    public List<PurchaseOrderLine> Lines { get; set; } = [];
}

public class PurchaseOrderLine : Entity
{
    public Guid PurchaseOrderId { get; set; }
    public Guid VariantId { get; set; }
    public long Qty { get; set; }
    public long Received { get; set; }
    public long UnitCost { get; set; }
}

/// <summary>What we owe suppliers: a bill is positive, a payment negative.</summary>
public class SupplierEntry : Entity, IAppendOnly
{
    public Guid SupplierId { get; set; }
    public Guid StoreId { get; set; }
    public string Kind { get; set; } = "bill";
    public string Reference { get; set; } = "";
    public long Amount { get; set; }
    public DateOnly Date { get; set; }
    public DateOnly? Due { get; set; }
    public Guid? RefId { get; set; }
    public DateTime At { get; set; }
    public Guid? UserId { get; set; }
}

// ---------- customers ----------

/// <summary>
/// Someone the shop deals with. Retail Plus kept clients and suppliers in two files with the same columns (CLIENTS.DBF and SUPPLIER.DBF),
/// and so do we. The old name stands behind a column where ours is different.
/// </summary>
public abstract class Party : Entity
{
    /// <summary>What receipts and lists show. For a client the person's name, or else the company; for a supplier the company.</summary>
    public string Name { get; set; } = "";
    public string FirstName { get; set; } = ""; // FNAME
    public string LastName { get; set; } = ""; // LNAME
    public string Title { get; set; } = "";
    public string Company { get; set; } = "";
    public string Address1 { get; set; } = ""; // ADDR1
    public string Address2 { get; set; } = ""; // ADDR2
    public string City { get; set; } = "";
    public string State { get; set; } = "";
    public string Zip { get; set; } = "";
    public string Country { get; set; } = "";
    public string Phone { get; set; } = ""; // WORKPHONE
    public string Ext { get; set; } = "";
    public string Fax { get; set; } = "";
    public string Mobile { get; set; } = ""; // HOMEPHONE, which its own window calls "Mobile"
    public string Email { get; set; } = "";
    public string Website { get; set; } = "";
    public string ClientType { get; set; } = "";
    public DateOnly? Birthday { get; set; }
    /// <summary>Kept up by each sale, or by each delivery from a supplier.</summary>
    public DateOnly? LastPurchase { get; set; } // LPURCHASE
    public DateOnly? LastMailing { get; set; } // LMAIL
    /// <summary>The tick beside a name in the old list: take this one along in the next mailing or print.</summary>
    public bool Flagged { get; set; } // PR
    public string AccountNo { get; set; } = ""; // ACCTNO
    /// <summary>The usual discount: what a client gets from us, or what a supplier gives us.</summary>
    public int DiscountBp { get; set; } // DISCOUNT
    /// <summary>For a client, 0 means no credit. In Retail Plus it meant credit without a limit.</summary>
    public long CreditLimit { get; set; } // CREDIT
    public string Notes { get; set; } = "";
    public bool Active { get; set; } = true;
}

public class Customer : Party, ITillData
{
    public long Number { get; set; } // CUSTNO
    /// <summary>Free of Tax 1, whatever its rate.</summary>
    public bool ExemptTax1 { get; set; }
    public bool ExemptTax2 { get; set; }
    public bool FreeOf(int taxNumber) => taxNumber == 2 ? ExemptTax2 : ExemptTax1;
    /// <summary>1 is the regular price. A level an item has no price for falls back to the regular one.</summary>
    public int PriceLevel { get; set; } = 1;
    public long Balance { get; set; }
    public long Points { get; set; }
    /// <summary>Month and year, such as 08/27.</summary>
    public string Expiry { get; set; } = "";
    public string ShipTo { get; set; } = "";
}

/// <summary>
/// Goods a customer ordered that were not in stock: the Customer Order Log, BACKORD.DBF. It changes no stock until it is filled, even when it is paid.
/// </summary>
public class CustomerOrder : Entity
{
    public long Number { get; set; }
    public Guid StoreId { get; set; }
    public Guid? CustomerId { get; set; } // CUSTNO
    public string Name { get; set; } = "";
    public string Company { get; set; } = "";
    public string Phone { get; set; } = "";
    public DateTime OrderedAt { get; set; } // ORDATE
    public Guid SoldBy { get; set; }
    /// <summary>The receipt it was paid on, when it was paid in advance.</summary>
    public string ReceiptNo { get; set; } = ""; // INVOICE
    public Guid VariantId { get; set; } // PLU
    public string Description { get; set; } = ""; // PROD, with BSIZE
    public long UnitPrice { get; set; }
    public long Qty { get; set; }
    public bool Paid { get; set; }
    public string Note { get; set; } = "";
    /// <summary>open, filled or cancelled.</summary>
    public string Status { get; set; } = "open";
    public DateTime? DoneAt { get; set; }
}

/// <summary>The photo of an item, a client or a supplier. Retail Plus kept only the path of a file on one computer (PICPATH).</summary>
public class Photo
{
    public Guid OwnerId { get; set; }
    /// <summary>The picture file itself. An item's is a thumbnail of about 2 KB, because a shop can have millions of items.</summary>
    public byte[] Data { get; set; } = [];
    /// <summary>Part of the picture's web address, so a browser keeps a picture until it is changed.</summary>
    public DateTime ChangedAt { get; set; }

    /// <summary>What kind of picture these bytes are, by how they begin, or null when they are none.</summary>
    public static string? Kind(byte[] d) =>
        d is [0xFF, 0xD8, 0xFF, ..] ? "image/jpeg" : d is [0x89, (byte)'P', (byte)'N', (byte)'G', ..] ? "image/png"
        : d is [(byte)'R', (byte)'I', (byte)'F', (byte)'F', _, _, _, _, (byte)'W', (byte)'E', (byte)'B', (byte)'P', ..] ? "image/webp" : null;

    /// <summary>The picture as a data address, which a page can show as it is. "" when there is none.</summary>
    public static string Address(byte[]? d) => d is null ? "" : $"data:{Kind(d)};base64,{Convert.ToBase64String(d)}";
}

/// <summary>What customers owe us, and their points. Balance and Points are the sums.</summary>
public class CustomerEntry : Entity, IAppendOnly
{
    public Guid CustomerId { get; set; }
    /// <summary>sale, payment, return, void or adjust.</summary>
    public string Kind { get; set; } = "";
    public long Amount { get; set; }
    public long Points { get; set; }
    public string Note { get; set; } = "";
    public Guid? RefId { get; set; }
    public DateTime At { get; set; }
    public Guid? UserId { get; set; }
}

// ---------- selling ----------

public class Shift : Entity
{
    public Guid StoreId { get; set; }
    public Guid TillId { get; set; }
    public Guid OpenedBy { get; set; }
    public DateTime OpenedAt { get; set; }
    public long OpeningCash { get; set; }
    public Guid? ClosedBy { get; set; }
    public DateTime? ClosedAt { get; set; }
    public long? CountedCash { get; set; }
    public string Note { get; set; } = "";
}

public class CashMove : Entity, IAppendOnly
{
    public Guid ShiftId { get; set; }
    /// <summary>Positive = paid in, negative = paid out.</summary>
    public long Amount { get; set; }
    public string Reason { get; set; } = "";
    public DateTime At { get; set; }
    public Guid UserId { get; set; }
}

public class Sale : Entity
{
    public Guid StoreId { get; set; }
    public Guid TillId { get; set; }
    public Guid? ShiftId { get; set; }
    public string ReceiptNo { get; set; } = "";
    /// <summary>"sale" or "return". A return's amounts are negative.</summary>
    public string Kind { get; set; } = "sale";
    public Guid? OriginalSaleId { get; set; }
    public DateTime SoldAt { get; set; }
    public DateOnly BusinessDate { get; set; }
    public Guid UserId { get; set; }
    public Guid? CustomerId { get; set; }
    public long Gross { get; set; }
    public long Discount { get; set; }
    public long Tax { get; set; }
    public long Total { get; set; }
    public long Rounding { get; set; }
    public long Cost { get; set; }
    public string? Coupon { get; set; }
    /// <summary>Where the goods go, when that is not the customer's own address.</summary>
    public string ShipTo { get; set; } = "";
    /// <summary>The customer's name and address as they were that day.</summary>
    public string BillTo { get; set; } = "";
    public string Note { get; set; } = "";
    /// <summary>The part that went on the customer's account. Such a sale is an invoice: a row of INVOICES.DBF.</summary>
    public long OnAccount { get; set; }
    /// <summary>What is still to be paid of it. (BALANCE)</summary>
    public long Due { get; set; }
    /// <summary>Late charges that are not paid yet. (PENALTY)</summary>
    public long Penalty { get; set; }
    public DateOnly? LastPaid { get; set; } // LASTPAID
    public long LastPaidAmount { get; set; } // LASTAMT
    public bool Flagged { get; set; } // PRTFLAG
    public bool Voided { get; set; }
    public DateTime? VoidedAt { get; set; }
    public Guid? VoidedBy { get; set; }
    public string VoidReason { get; set; } = "";
    public bool MadeOffline { get; set; }
    public DateTime ReceivedAt { get; set; }
    /// <summary>Why a person should look at this sale: totals, price, rfid, credit, staff, time.</summary>
    public string Flags { get; set; } = "";
    public DateTime? ReviewedAt { get; set; }
    public Guid? ReviewedBy { get; set; }
    public List<SaleLine> Lines { get; set; } = [];
    public List<Payment> Payments { get; set; } = [];
}

public class SaleLine : Entity
{
    public Guid SaleId { get; set; }
    public int LineNo { get; set; }
    public Guid VariantId { get; set; }
    public Guid? OriginalLineId { get; set; }
    public string Description { get; set; } = "";
    public long Qty { get; set; }
    public long UnitPrice { get; set; }
    public long Discount { get; set; }
    public string DiscountName { get; set; } = "";
    public int TaxBp { get; set; }
    public long Tax { get; set; }
    public long Total { get; set; }
    public long Cost { get; set; }
    public long Returned { get; set; }
    public string Epcs { get; set; } = "";
    /// <summary>The serial numbers sold on this line, as printed on the receipt.</summary>
    public string Serials { get; set; } = "";
    /// <summary>What the salesperson earns on this line.</summary>
    public long Commission { get; set; }
    /// <summary>The price printed on a scale label. It is what the customer pays, so the weight is worked out from it.</summary>
    public long? LabelTotal { get; set; }
}

public class Payment : Entity
{
    public Guid SaleId { get; set; }
    /// <summary>cash, card, wallet, cheque, account or points.</summary>
    public string Method { get; set; } = "cash";
    /// <summary>For a card: visa, mastercard, amex, discover, store or other. "" when nobody said.</summary>
    public string Card { get; set; } = "";
    public long Amount { get; set; }
    public string Reference { get; set; } = "";
}

/// <summary>What happened to an invoice after the sale: payments, refunds of a payment, and late charges.</summary>
public class InvoicePayment : Entity, IAppendOnly
{
    public Guid SaleId { get; set; }
    public Guid CustomerId { get; set; }
    /// <summary>payment, refund or charge.</summary>
    public string Kind { get; set; } = "payment";
    /// <summary>What it took off the invoice itself. A refund is negative.</summary>
    public long Amount { get; set; }
    /// <summary>What it took off the late charge or, for "charge", what was added to it.</summary>
    public long Charge { get; set; }
    public string Method { get; set; } = "";
    public DateOnly Date { get; set; }
    public string Note { get; set; } = "";
    public DateTime At { get; set; }
    public Guid? UserId { get; set; }
}

// ---------- RFID ----------

/// <summary>One single piece of stock. 50 shirts are 50 of these rows, each with its own EPC.</summary>
public class RfidTag
{
    /// <summary>The piece's EPC in upper-case hex.</summary>
    public string Epc { get; set; } = "";
    /// <summary>The maker's serial number, for items that have one.</summary>
    public string Serial { get; set; } = "";
    public Guid VariantId { get; set; }
    public Guid StoreId { get; set; }
    /// <summary>in-stock, sold, missing, in-transit or retired.</summary>
    public string Status { get; set; } = "in-stock";
    public Guid? SaleId { get; set; }
    /// <summary>The stock entry this piece came in with.</summary>
    public Guid? MoveId { get; set; }
    /// <summary>True when the system made this EPC. It must still be written to a tag before a reader can see it.</summary>
    public bool Made { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? LastSeenAt { get; set; }
    public Guid? LastReaderId { get; set; }
    /// <summary>While a tag sits in one till's cart, no other till can sell it.</summary>
    public Guid? ClaimedBy { get; set; }
    public DateTime? ClaimExpires { get; set; }
    /// <summary>True when the piece was sold by its stock code and nobody read an EPC: this one was only the next in line. If it turns up later, another takes its place.</summary>
    public bool Guessed { get; set; }
    /// <summary>When a customer took it: a trolley reader or a till saw it, or the shelf reader no longer does. Empty while it is in its place.</summary>
    public DateTime? PickedAt { get; set; }
    /// <summary>The expiry date of this very piece, when one was entered with it.</summary>
    public DateOnly? Expires { get; set; }
    /// <summary>1: on the shelf. 0: picked by a customer and not paid for. 2: sold and paid. Empty for anything else. The database works it out from the columns above, so it can never say something different.</summary>
    public int? Flag { get; private set; }
}

public class RfidReader : Entity
{
    public Guid StoreId { get; set; }
    public string Name { get; set; } = "";
    /// <summary>"till" (fills a cart), "stock" (receives and counts), "shelf" (sees what is there and what is taken), "trolley" (sees what a customer has) or "door" (warns about unpaid items).</summary>
    public string Purpose { get; set; } = "till";
    public Guid? TillId { get; set; }
    public string KeyHash { get; set; } = "";
    /// <summary>For a D2184B, which this server goes and asks: "192.168.0.178:4001" or "COM3". Empty for a reader that sends what it reads by itself.</summary>
    public string Address { get; set; } = "";
    /// <summary>The antennas to use, such as "1,2".</summary>
    public string Antennas { get; set; } = "1";
    /// <summary>How strongly it sends, in dBm. 0 leaves it as the reader is set.</summary>
    public int Power { get; set; }
    /// <summary>The output port of a D2184B at the door that switches on a siren or a lamp: 3 (GPIO3) or 4 (GPIO4). 0: none.</summary>
    public int Siren { get; set; }
    /// <summary>"U300" for a Chainway U300. Empty: a D2184B when it has an address, otherwise some other make.</summary>
    public string Model { get; set; } = "";
    public DateTime? LastSeenAt { get; set; }
    public bool Active { get; set; } = true;
    /// <summary>The beep of a D2184B: 0 quiet, 1 after every round, 2 for every tag. Null leaves it as the reader is set.</summary>
    public int? Beep { get; set; }
    /// <summary>Taken out of the list. Kept because old door alarms name it.</summary>
    public DateTime? RemovedAt { get; set; }
}

/// <summary>
/// What one antenna of a reader is for. So one machine can serve several counters, the stock desk and the gate, and a counter can have antennas of several machines.
/// A reader without any of these uses its own purpose for all its antennas.
/// </summary>
public class RfidAntenna : Entity
{
    public Guid ReaderId { get; set; }
    /// <summary>The number printed next to the socket, from 1.</summary>
    public int Number { get; set; }
    /// <summary>As the purpose of a reader.</summary>
    public string Purpose { get; set; } = "till";
    public Guid? TillId { get; set; }
    /// <summary>How strongly this antenna sends, in dBm. A counter reads near, a gate far. 0 leaves it as the reader is set.</summary>
    public int Power { get; set; }
}

public class RfidAlert : Entity
{
    public Guid StoreId { get; set; }
    public Guid? ReaderId { get; set; }
    /// <summary>The antenna that saw it, when the reader's antennas have places of their own. Otherwise 0.</summary>
    public int Antenna { get; set; }
    public string Epc { get; set; } = "";
    public Guid? VariantId { get; set; }
    public string Kind { get; set; } = "door";
    public DateTime At { get; set; }
    public DateTime? ClearedAt { get; set; }
    public Guid? ClearedBy { get; set; }
}

// ---------- money ----------

/// <summary>A named cash box or bank account. Every payment out must name one.</summary>
public class MoneyAccount : Entity
{
    public string Name { get; set; } = "";
    public string Kind { get; set; } = "bank";
    public Guid? StoreId { get; set; }
    public bool Active { get; set; } = true;
}

public class MoneyEntry : Entity, IAppendOnly
{
    public Guid AccountId { get; set; }
    public Guid StoreId { get; set; }
    /// <summary>expense, supplier, customer or reversal. Money out is negative.</summary>
    public string Kind { get; set; } = "expense";
    public string Category { get; set; } = "";
    public string Note { get; set; } = "";
    public long Amount { get; set; }
    public DateOnly Date { get; set; }
    public Guid? RefId { get; set; }
    public DateTime At { get; set; }
    public Guid? UserId { get; set; }
}
