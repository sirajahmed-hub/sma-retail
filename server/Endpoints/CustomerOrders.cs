using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

public record CustomerOrderBody(Guid VariantId, long Qty, long? UnitPrice = null, Guid? CustomerId = null, string? Name = null, string? Phone = null, bool Paid = false, string? ReceiptNo = null, string? Note = null, Guid? StoreId = null);

/// <summary>The Customer Order Log: goods that were not in stock when the customer asked. It changes no stock until the goods are sold.</summary>
public static class CustomerOrderEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        string[] who = [Perm.Customers, Perm.Purchasing, Perm.Stock];
        var orders = api.MapGroup("/customer-orders");
        orders.MapGet("", async (string? status, string? q, Guid? storeId, Db db, Current me) => await List(db, me.StoreFilter(storeId), status ?? "open", q, 300)).Needs(who);
        orders.MapPost("", async (CustomerOrderBody b, Db db, Current me, Numbers numbers, TimeProvider clock, Audit audit) =>
        {
            var store = b.StoreId ?? me.User!.StoreId ?? throw new Refuse("store.needed", "Choose a store.");
            me.NeedStore(store);
            return await Add(b, store, db, me, numbers, clock, audit);
        }).Needs(who);
        orders.MapPost("/{id:guid}/cancel", async (Guid id, Db db, Current me, TimeProvider clock, Audit audit) =>
        {
            var o = await db.CustomerOrders.FindAsync(id) ?? throw Refuse.NotFound("That order");
            me.NeedStore(o.StoreId);
            return await Cancel(id, o.StoreId, db, clock, audit);
        }).Needs(who);
    }

    public static async Task<object> List(Db db, Guid? store, string status, string? q, int most)
    {
        var rows = db.CustomerOrders.AsNoTracking().Where(o => (store == null || o.StoreId == store) && (status == "all" || o.Status == status));
        foreach (var w in Common.Words(q)) { var like = Common.Like(w); rows = rows.Where(o => EF.Functions.Like(o.Name, like) || EF.Functions.Like(o.Company, like) || EF.Functions.Like(o.Phone, like) || EF.Functions.Like(o.Description, like)); }
        var start = Common.Start(q ?? "");
        var second = rows;
        foreach (var word in Common.Words(q).Select(Common.Word)) second = second.Where(o => EF.Functions.Like(" " + o.Name, word) || EF.Functions.Like(" " + o.Company, word) || EF.Functions.Like(" " + o.Description, word));
        if (Common.Words(q).Length > 0) rows = await rows.Best(rows.Where(o => EF.Functions.Like(o.Name, start) || EF.Functions.Like(o.Company, start) || EF.Functions.Like(o.Phone, start) || EF.Functions.Like(o.Description, start)), second);
        // By name, as in the old log, so everything one person waits for stands together.
        return await rows.OrderBy(o => o.Status == "open" ? 0 : 1).ThenBy(o => o.Name).ThenBy(o => o.OrderedAt).Take(most).Select(o => new
        {
            o.Id, o.Number, o.StoreId, Store = db.Stores.Where(s => s.Id == o.StoreId).Select(s => s.Name).FirstOrDefault(), o.CustomerId, o.Name, o.Company, o.Phone, o.OrderedAt, o.VariantId, o.Description, o.UnitPrice, o.Qty, o.Paid, o.ReceiptNo, o.Note, o.Status, o.DoneAt,
            Sku = db.Variants.Where(v => v.Id == o.VariantId).Select(v => v.Sku).FirstOrDefault(), SoldBy = db.Users.Where(u => u.Id == o.SoldBy).Select(u => u.FullName).FirstOrDefault(),
            OnHand = db.StockLevels.Where(l => l.VariantId == o.VariantId && l.StoreId == o.StoreId).Select(l => l.OnHand).FirstOrDefault(),
        }).ToListAsync();
    }

    public static async Task<object> Add(CustomerOrderBody b, Guid store, Db db, Current me, Numbers numbers, TimeProvider clock, Audit audit)
    {
        var v = await db.Variants.Include(v => v.Product).FirstOrDefaultAsync(v => v.Id == b.VariantId && v.Active) ?? throw Refuse.NotFound("That product");
        var c = b.CustomerId is { } id ? await db.Customers.FindAsync(id) ?? throw Refuse.NotFound("That customer") : null;
        var o = new CustomerOrder
        {
            Number = await numbers.Next<CustomerOrder>(x => x.Number), StoreId = store, CustomerId = c?.Id, Name = c?.Name ?? Common.Text(b.Name, "The customer's name"), Company = c?.Company ?? "",
            Phone = Common.Text(b.Phone is { Length: > 0 } typed ? typed : c is null ? "" : c.Mobile != "" ? c.Mobile : c.Phone, "The phone", 30, required: false), OrderedAt = clock.GetUtcNow().UtcDateTime, SoldBy = me.UserId,
            VariantId = v.Id, Description = SalesService.Describe(v), Qty = Common.Qty(b.Qty), UnitPrice = Common.Amount(b.UnitPrice ?? v.Price, "The price"),
            // "Paid" lets the goods leave later at no charge, so it needs the receipt that shows the money.
            Paid = b.Paid, ReceiptNo = Common.Text(b.ReceiptNo, "The receipt number", 40, required: b.Paid).ToUpperInvariant(), Note = Common.Text(b.Note, "The note", 300, required: false),
        };
        if (o.Paid && !await db.Sales.AnyAsync(s => s.ReceiptNo == o.ReceiptNo && s.StoreId == store && !s.Voided)) throw new Refuse("order.receipt", $"There is no receipt {o.ReceiptNo} at this store.");
        db.CustomerOrders.Add(o);
        await audit.Write("customer.order", o.Number.ToString(), $"{Money.ShowQty(o.Qty)} {o.Description} for {o.Name}" + (o.Paid ? $", paid on {o.ReceiptNo}" : ""), store);
        return new { o.Id, o.Number };
    }

    public static async Task<IResult> Cancel(Guid id, Guid store, Db db, TimeProvider clock, Audit audit)
    {
        var o = await db.CustomerOrders.FirstOrDefaultAsync(o => o.Id == id && o.StoreId == store) ?? throw Refuse.NotFound("That order");
        if (o.Status != "open") throw new Refuse("order.status", "That order is already finished.", 409);
        o.Status = "cancelled"; o.DoneAt = clock.GetUtcNow().UtcDateTime;
        await audit.Write("customer.order.cancelled", o.Number.ToString(), $"{o.Description} for {o.Name}", store);
        return Results.NoContent();
    }
}
