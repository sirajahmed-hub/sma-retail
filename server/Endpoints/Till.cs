using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;
using SmaRetail.Services;

namespace SmaRetail.Endpoints;

/// <summary>A set-up code, and the till it was typed for when someone chose one from the list.</summary>
public record EnrolBody(string Code, Guid? TillId = null);
public record TillSignInBody(string StaffCode, string Pin);
public record OwnPinBody(string Current, string Next);
public record ApproveBody(string StaffCode, string Pin, string Permission);
public record SyncBody(TillEvent[] Events);
public record VoidBody(string Reason, ApprovalIn[]? Approvals);
public record EpcsBody(string[] Epcs);

public static class TillEndpoints
{
    /// <summary>A store as tills and receipts show it.</summary>
    public static object Shown(Store s) => new { s.Id, s.Code, s.Name, s.Address, s.Address2, s.City, s.State, s.Zip, s.Country, s.Phone, s.Fax, s.TaxNumber, s.TimeZone, s.Currency, s.PricesIncludeTax, s.CashRounding, s.ReceiptFooter };

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static void Map(RouteGroupBuilder api)
    {
        var till = api.MapGroup("/till");

        till.MapPost("/enrol", async (EnrolBody b, HttpContext ctx, Db db, Current me, Audit audit, TimeProvider clock) =>
        {
            var hash = Secrets.HashToken((b.Code ?? "").Trim().Replace("-", "").ToUpperInvariant());
            var now = clock.GetUtcNow().UtcDateTime;
            var t = await db.Tills.FirstOrDefaultAsync(t => t.EnrolCodeHash == hash && t.EnrolCodeExpires > now && !t.Retired)
                ?? throw new Refuse("till.code", "That code is not right or has expired. Ask for a new one in Admin, Tills.", 401);
            // Both are checked before the code is used up, so it still works where it belongs.
            if (b.TillId is { } chosen && chosen != t.Id) throw new Refuse("till.othercode", $"That is the code of {t.Name}. Type the code of the till you chose.", 409);
            await NeedOpenStore(db, t);
            var others = TillKeys.Kept(ctx, me, t.Id);
            TillKeys.Write(ctx, [TillKeys.Make(t, now), .. others]); // an earlier device for this till stops working here
            await audit.Write("till.enrolled", t.Name, "", t.StoreId);
            return new { t.Id, t.Name };
        }).Open().RequireRateLimiting("signin");

        // For "Which till are you opening?": every till, and whether this browser may open it. Names only.
        till.MapGet("/choices", async (Db db, Current me) =>
        {
            var mine = me.Tills.Select(t => t.Id).ToList();
            var open = await db.Shifts.Where(s => s.ClosedAt == null && mine.Contains(s.TillId)).Select(s => s.TillId).ToListAsync();
            var rows = await db.Tills.AsNoTracking().Where(t => !t.Retired)
                .Join(db.Stores.Where(s => s.Active), t => t.StoreId, s => s.Id, (t, s) => new { t.Id, t.Name, t.Number, t.StoreId, Store = s.Name }).ToListAsync();
            return rows.OrderBy(x => x.Store).ThenBy(x => x.StoreId).ThenBy(x => x.Number)
                .Select(x => new { x.Id, x.Name, x.StoreId, x.Store, Ready = mine.Contains(x.Id), ShiftOpen = open.Contains(x.Id) });
        }).TillDevice();

        till.MapPost("/signin", async (TillSignInBody b, HttpContext ctx, Db db, Current me, SignInService signIn, SettingsStore settings) =>
        {
            var u = await ByPin(db, me, signIn, b.StaffCode, b.Pin, "PIN");
            if (!u.Role!.PermissionSet().Contains(Perm.Sell)) throw new Refuse("auth.denied", "Your role does not allow selling.", 403);
            await NeedOpenStore(db, me.Till!);
            await signIn.Start(ctx, u, "till", me.Till);
            return new { u.Id, u.FullName, u.StaffCode, Perms = u.Role.PermissionSet(), OfflineHours = await settings.Number("till.offlineHours") };
        }).TillDevice().RequireRateLimiting("signin").WithMetadata(new OwnTransaction());

        // The person at the till changes their own PIN. They prove it is them with the old one, because a till can be left open.
        till.MapPost("/pin", async (OwnPinBody b, Db db, Current me, SignInService signIn, SettingsStore settings, Audit audit) =>
        {
            var u = await signIn.Check(me.User!, b.Current ?? "", x => x.PinHash, "PIN change");
            Secrets.CheckPin(b.Next ?? "");
            if (b.Next == b.Current) throw new Refuse("pin.same", "Choose a PIN you are not already using.");
            u.PinHash = Secrets.Hash(b.Next!); u.FailedCount = 0;
            await db.SaveChangesAsync();
            var here = me.Session!.Id;
            await db.Sessions.Where(s => s.UserId == u.Id && s.Kind == "till" && s.Id != here).ExecuteDeleteAsync();
            await audit.Write("pin.changed", u.UserName, me.Till!.Name, me.Till.StoreId);
            return new { OfflineHours = await settings.Number("till.offlineHours") };
        }).TillStaff().RequireRateLimiting("signin").WithMetadata(new OwnTransaction());

        till.MapPost("/approve", async (ApproveBody b, Db db, Current me, SignInService signIn, TimeProvider clock, Audit audit) =>
        {
            if (!Perm.Approvable.Contains(b.Permission ?? "")) throw new Refuse("approval.unknown", "That cannot be approved at the till.");
            var u = await ByPin(db, me, signIn, b.StaffCode, b.Pin, "Approval");
            if (!u.Role!.PermissionSet().Contains(b.Permission!)) throw new Refuse("auth.denied", $"{u.FullName} is not allowed to approve this.", 403);
            var token = Secrets.NewToken();
            u.FailedCount = 0;
            db.Approvals.Add(new Approval { TokenHash = Secrets.HashToken(token), TillId = me.TillId, UserId = u.Id, Permission = b.Permission!, ExpiresAt = clock.GetUtcNow().UtcDateTime.AddMinutes(10) });
            await db.SaveChangesAsync();
            await audit.Write("approval.given", b.Permission!, me.Till!.Name, me.Till.StoreId, u);
            return new { Token = token, UserId = u.Id, u.FullName };
        }).TillDevice().RequireRateLimiting("signin").WithMetadata(new OwnTransaction());

        // Everything a till needs to sell on its own. Costs are never sent here, nor are customers' balances, addresses or birthdays.
        till.MapGet("/data", async (Db db, Current me, Versions versions, SettingsStore settings, ReaderLinks links, TimeProvider clock, long? catalog, long? stock) =>
        {
            var t = me.Till!;
            var now = clock.GetUtcNow().UtcDateTime;
            await db.Tills.Where(x => x.Id == t.Id).ExecuteUpdateAsync(u => u.SetProperty(x => x.LastSeenAt, now));
            long cv = versions.Catalog, sv = versions.Stock; // read before the data: at worst the till fetches twice
            var store = await db.Stores.AsNoTracking().FirstAsync(s => s.Id == t.StoreId);
            var shift = await db.Shifts.AsNoTracking().Where(s => s.TillId == t.Id && s.ClosedAt == null).Select(s => new { s.Id, s.OpenedAt, s.OpeningCash, s.OpenedBy }).FirstOrDefaultAsync();
            var catalogPart = catalog == cv ? null : new
            {
                Store = Shown(store),
                Categories = await db.Categories.AsNoTracking().OrderBy(c => c.Name).ToListAsync(),
                TaxRates = await db.TaxRates.AsNoTracking().Where(r => r.Active).Select(r => new { r.Id, r.Name, r.RateBp, r.Number }).ToListAsync(),
                Products = await db.Products.AsNoTracking().Where(p => p.Active).OrderBy(p => p.Name).Select(p => new
                {
                    p.Id, p.Name, p.CategoryId, p.TaxRateId, p.Kind, p.Unit, p.SoldByWeight, p.TrackRfid, p.TrackExpiry, p.Serialized, p.Notes,
                    p.SupplierId, p.SubCategory, p.SaleMessage, p.ReceiptMessage, Photo = db.Photos.Any(x => x.OwnerId == p.Id),
                    Variants = p.Variants.Where(v => v.Active).OrderBy(v => v.Sku).Select(v => new { v.Id, v.Label, v.Sku, v.Barcode, v.Price, v.Price2, v.Price3, v.Price4, v.Break2, v.Break3, v.Break4, v.Bin, v.CaseId, v.CaseQty, v.SubstituteId, v.TagAlongId }).ToList(),
                }).ToListAsync(),
                Suppliers = await db.Suppliers.AsNoTracking().Where(s => db.Products.Any(p => p.Active && p.SupplierId == s.Id)).Select(s => new { s.Id, s.Name }).ToListAsync(),
                Bundles = await db.BundleItems.AsNoTracking().Select(b => new { b.BundleVariantId, b.ComponentVariantId, b.Qty }).ToListAsync(),
                Promotions = await db.Promotions.AsNoTracking().Where(p => p.Active && (p.StoreId == null || p.StoreId == t.StoreId)).ToListAsync(),
                Customers = await db.Customers.AsNoTracking().Where(c => c.Active).OrderBy(c => c.Name).Select(c => new { c.Id, c.Number, c.AccountNo, c.Name, c.FirstName, c.LastName, c.Company, c.Phone, c.Mobile, c.Email, c.PriceLevel, c.DiscountBp, c.ExemptTax1, c.ExemptTax2 }).ToListAsync(),
                ClientTypes = await db.Customers.Where(c => c.ClientType != "").Select(c => c.ClientType).Distinct().OrderBy(x => x).Take(100).ToListAsync(),
                Settings = new
                {
                    Business = await settings.Get("business.name"), Oversell = await settings.Get("stock.oversell"),
                    Card = await settings.Get("pay.card") == "on", Wallet = await settings.Get("pay.wallet") == "on", Cheque = await settings.Get("pay.cheque") == "on", Account = await settings.Get("pay.account") == "on",
                    PointValue = await settings.Number("loyalty.pointValue"),
                    ScaleLabels = await settings.Get("scale.labels") == "on", ScalePrice = await settings.Get("scale.price"),
                },
            };
            var today = store.DateAt(now);
            // Only the items that changed, when the till says what it has and that was not long ago.
            var changed = stock is { } had ? versions.StockSince(had) : null;
            var only = changed is { Count: <= 500 } ? changed.ToList() : null;
            var pieces = db.RfidTags.AsNoTracking().Where(r => r.StoreId == t.StoreId && (r.Status == "in-stock" || r.Status == "missing") && (only == null || only.Contains(r.VariantId)));
            var stockPart = stock == sv ? null : new
            {
                Only = only,
                Levels = await db.StockLevels.AsNoTracking().Where(l => l.StoreId == t.StoreId && (only == null || only.Contains(l.VariantId))).Select(l => new { V = l.VariantId, Q = l.OnHand }).ToListAsync(),
                Tags = await pieces.Where(r => !r.Made || r.LastSeenAt != null || r.Serial != "" || r.Status != "in-stock").Select(r => new { E = r.Epc, V = r.VariantId, S = r.Serial == "" ? null : r.Serial, Made = r.Made && r.LastSeenAt == null }).ToListAsync(),
                // There can be many thousands of these, all numbered by us, so "1 to 250" says it all.
                Made = RfidService.Runs(await pieces.Where(r => r.Made && r.LastSeenAt == null && r.Serial == "" && r.Status == "in-stock").Select(r => new ValueTuple<Guid, string>(r.VariantId, r.Epc)).ToListAsync()),
                Expired = await db.Batches.AsNoTracking().Where(b => b.StoreId == t.StoreId && b.Remaining > 0).GroupBy(b => b.VariantId)
                    .Where(g => g.Max(b => b.Expires) < today).Select(g => g.Key).ToListAsync(),
            };
            return new
            {
                CatalogVersion = cv, StockVersion = sv, ServerTime = now,
                Till = new { t.Id, t.Number, t.Name, t.LastReceiptSeq }, Shift = shift, Catalog = catalogPart, Stock = stockPart,
                Reader = await ReaderOf(db, links, t),
            };
        }).TillDevice();

        // Sales made by a till, in order. Each one stands alone: one bad sale never holds up the rest.
        till.MapPost("/sync", async (SyncBody b, Db db, Current me, SalesService sales, Audit audit, ILogger<SalesService> log) =>
        {
            if (b.Events is not { Length: > 0 and <= 50 }) throw new Refuse("sync.size", "Send between 1 and 50 events.");
            var results = new List<EventResult>();
            foreach (var e in b.Events)
            {
                await using var tx = await db.BeginWrite();
                var t = await db.Tills.FirstAsync(x => x.Id == me.Till!.Id);
                EventResult r;
                try
                {
                    r = e.Type switch
                    {
                        "shift.open" => await sales.OpenShift(Read<ShiftOpenIn>(e), t),
                        "shift.close" => await sales.CloseShift(Read<ShiftCloseIn>(e), t),
                        "cash" => await sales.MoveCash(Read<CashMoveIn>(e), t),
                        "sale" => await sales.Accept(Read<SaleIn>(e), t),
                        _ => throw new Refuse("sync.type", "Unknown event.", 422),
                    };
                    await tx.CommitAsync();
                    db.Announce();
                }
                catch (Exception x) when (x is Refuse or DbUpdateException or JsonException)
                {
                    await tx.RollbackAsync();
                    db.ChangeTracker.Clear();
                    audit.Forget();
                    var id = e.Data.ValueKind == JsonValueKind.Object && e.Data.TryGetProperty("id", out var v) && v.ValueKind == JsonValueKind.String && v.TryGetGuid(out var g) ? g : Guid.Empty;
                    var (code, message) = x is Refuse f ? (f.Code, f.Message) : ("event.invalid", "The server could not read this record.");
                    if (x is not Refuse) log.LogWarning(x, "Till event {Id} refused", id);
                    // Kept in full, so a refused sale can still be looked into by hand.
                    var raw = e.Data.ValueKind == JsonValueKind.Undefined ? "" : e.Data.GetRawText();
                    if (!await db.Audit.AnyAsync(a => a.Action == "till.refused" && a.Subject == id.ToString()))
                        await audit.Write("till.refused", id.ToString(), $"{t.Name}: {code}. {(raw.Length > 4000 ? raw[..4000] : raw)}", t.StoreId);
                    r = new(id, "refused", code, message);
                }
                db.ChangeTracker.Clear();
                results.Add(r);
            }
            return new { Results = results };
        }).TillDevice().WithMetadata(new OwnTransaction());

        till.MapGet("/sales", async (string? q, Guid? customerId, Db db, Current me, RfidService rfid) =>
        {
            var t = me.Till!;
            var query = db.Sales.AsNoTracking().Where(s => s.StoreId == t.StoreId);
            q = (q ?? "").Trim().ToUpperInvariant();
            if (customerId is { } client) query = query.Where(s => s.CustomerId == client && (q == "" || s.ReceiptNo.EndsWith(q)));
            else if (q == "") query = query.Where(s => s.TillId == t.Id);
            else query = query.Where(s => s.ReceiptNo == q || s.ReceiptNo.EndsWith("-" + q) || db.Customers.Any(c => c.Id == s.CustomerId && (c.Phone == q || c.Mobile == q)));
            var rows = await query.OrderByDescending(s => s.SoldAt).ThenBy(s => s.Id).Take(30).Select(s => new
            {
                s.Id, s.ReceiptNo, s.Kind, s.SoldAt, s.Total, s.Rounding, s.Voided, s.TillId, s.ShiftId, s.Gross, s.Discount, s.Tax, s.ShipTo, s.BillTo, s.Note, Till = db.Tills.Where(x => x.Id == s.TillId).Select(x => x.Name).FirstOrDefault(),
                Customer = db.Customers.Where(c => c.Id == s.CustomerId).Select(c => c.Name).FirstOrDefault(),
                Cashier = db.Users.Where(u => u.Id == s.UserId).Select(u => u.FullName).FirstOrDefault(),
                Lines = s.Lines.OrderBy(l => l.LineNo).Select(l => new { l.Id, l.VariantId, l.Description, l.Qty, l.UnitPrice, l.Discount, l.DiscountName, l.TaxBp, l.Tax, l.Total, l.Returned, l.Epcs, l.Serials }).ToList(),
                Payments = s.Payments.Select(p => new { p.Method, p.Card, p.Amount, p.Reference }).ToList(),
            }).AsSplitQuery().ToListAsync();
            // The EPCs nobody read when they were sold. A return need not ask for those.
            var ids = rows.Select(r => r.Id).ToList();
            var guessed = (await db.RfidTags.AsNoTracking().Where(r => r.SaleId != null && ids.Contains(r.SaleId.Value) && r.Guessed).Select(r => new { r.SaleId, r.VariantId, r.Epc }).ToListAsync()).ToLookup(r => (r.SaleId!.Value, r.VariantId), r => r.Epc);
            var epcs = await rfid.OnReceipts(rows.SelectMany(s => s.Lines.Select(l => new ReceiptLine(l.Id, s.Id, l.VariantId, l.Qty, l.Returned, l.Epcs))));
            return rows.Select(s => new
            {
                s.Id, s.ReceiptNo, s.Kind, s.SoldAt, s.Total, s.Rounding, s.Voided, s.TillId, s.ShiftId, s.Gross, s.Discount, s.Tax, s.ShipTo, s.BillTo, s.Note, s.Till, s.Customer, s.Cashier, s.Payments,
                Lines = s.Lines.Select(l => new { l.Id, l.VariantId, l.Description, l.Qty, l.UnitPrice, l.Discount, l.DiscountName, l.TaxBp, l.Tax, l.Total, l.Returned, Epcs = epcs[l.Id], l.Serials, Guessed = guessed[(s.Id, l.VariantId)] }),
            });
        }).TillStaff();

        till.MapPost("/returns", (ReturnIn b, Current me, SalesService sales) => sales.Return(b, me.Till!)).TillStaff();

        till.MapPost("/sales/{id:guid}/void", async (Guid id, VoidBody b, Current me, SalesService sales) =>
        {
            await sales.Void(id, b.Reason, b.Approvals, me.Till!);
            return Results.NoContent();
        }).TillStaff();

        till.MapGet("/shift/{id:guid}", async (Guid id, Db db, Current me, SalesService sales) =>
        {
            var s = await db.Shifts.AsNoTracking().FirstOrDefaultAsync(s => s.Id == id && s.TillId == me.TillId) ?? throw Refuse.NotFound("That shift");
            // The cashier counts first and sees the expected figure only after closing.
            var closed = s.ClosedAt != null;
            return new
            {
                s.Id, s.OpenedAt, s.ClosedAt, s.OpeningCash, s.CountedCash, Expected = closed ? await sales.ExpectedCash(s) : (long?)null,
                Sales = await db.Sales.CountAsync(x => x.ShiftId == id && x.Kind == "sale" && !x.Voided),
                Payments = closed ? await db.Sales.Where(x => x.ShiftId == id && !x.Voided).SelectMany(x => x.Payments).GroupBy(p => p.Method).Select(g => new { Method = g.Key, Amount = g.Sum(p => p.Amount) }).ToListAsync() : null,
            };
        }).TillStaff();

        // For the Photo button in Find Item. A till asks for one at a time, not for all of them.
        till.MapGet("/photo/{id:guid}", async (Guid id, Db db) => new { Data = Photo.Address(await db.Photos.Where(p => p.OwnerId == id && db.Products.Any(x => x.Id == id)).Select(p => p.Data).FirstOrDefaultAsync()) }).TillStaff();

        till.MapGet("/orders", async (Db db, Current me) => await CustomerOrderEndpoints.List(db, me.Till!.StoreId, "open", null, 200)).TillStaff();
        till.MapPost("/orders", async (CustomerOrderBody b, Db db, Current me, Numbers numbers, TimeProvider clock, Audit audit) => await CustomerOrderEndpoints.Add(b, me.Till!.StoreId, db, me, numbers, clock, audit)).TillStaff();
        till.MapPost("/orders/{id:guid}/cancel", async (Guid id, Db db, Current me, TimeProvider clock, Audit audit) => await CustomerOrderEndpoints.Cancel(id, me.Till!.StoreId, db, clock, audit)).TillStaff();

        till.MapGet("/customers/{id:guid}", async (Guid id, Db db, SettingsStore settings) =>
        {
            var c = await db.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.Id == id && c.Active) ?? throw Refuse.NotFound("That customer");
            return new { Client = ClientService.ForTill(c), c.Points, PointsValue = c.Points * await settings.Number("loyalty.pointValue"), CreditLeft = Math.Max(0, c.CreditLimit - c.Balance) };
        }).TillStaff();

        // For the lines in sight in Find Client. A till never saves addresses or birthdays, so it asks for them while it shows them.
        till.MapGet("/customers/details", async (string? ids, Db db) =>
        {
            var wanted = (ids ?? "").Split(',').Take(100).Select(x => Guid.TryParse(x, out var id) ? id : Guid.Empty).ToList();
            return (await db.Customers.AsNoTracking().Where(c => c.Active && wanted.Contains(c.Id)).ToListAsync()).Select(ClientService.ForTill);
        }).TillStaff();

        // The same Client Entry as in the office. The office keeps the photo and the notes, and only some roles may set prices and tax.
        till.MapPost("/customers", async (ClientBody b, ClientService clients) => ClientService.ForTill(await clients.Add(b with { Picture = null, Notes = null }))).TillStaff();
        till.MapPut("/customers/{id:guid}", async (Guid id, ClientBody b, ClientService clients) => ClientService.ForTill(await clients.Change(id, b with { Picture = null, Notes = null }))).TillStaff();

        till.MapPost("/claim", (EpcsBody b, Current me, RfidService rfid) => rfid.Claim(b.Epcs, me.Till!)).TillStaff();
        till.MapPost("/release", async (EpcsBody b, Current me, RfidService rfid) => { await rfid.Release(b.Epcs, me.Till!); return Results.NoContent(); }).TillDevice();

        // What lies on this till's own readers now. The live reads tell each tag once, so they stay silent about what was there before, such as the items of a return.
        till.MapGet("/reads/now", async (Db db, Current me, RfidFeed feed, TimeProvider clock) =>
        {
            var all = await Spot.Of(db, db.RfidReaders.Where(r => r.StoreId == me.Till!.StoreId && r.Active));
            var mine = all.Where(x => x.Spot.Purpose == "till" && x.Spot.TillId == me.Till!.Id).ToList();
            var shared = all.GroupBy(x => x.Reader.Id).Where(g => RfidFeed.Shared(g.Select(x => x.Spot))).Select(g => g.Key).ToHashSet();
            var since = clock.GetUtcNow().UtcDateTime.AddSeconds(-10); // a weak tag answers only now and then
            return new { Readers = mine.Count, Epcs = feed.On(me.Till!.Id, mine.Select(x => (x.Reader.Id, x.Spot.Key, shared.Contains(x.Reader.Id))).Distinct(), since) };
        }).TillStaff();

        // Live tag reads for this till, pushed as they happen.
        till.MapGet("/reads", async (long? since, HttpContext ctx, Current me, RfidFeed feed) =>
        {
            ctx.Response.ContentType = "text/event-stream";
            ctx.Response.Headers["X-Accel-Buffering"] = "no";
            // A browser that connects again by itself sends the number of the last read it got.
            var last = long.TryParse(ctx.Request.Headers["Last-Event-ID"], out var heard) ? heard : since ?? 0;
            if (last > feed.Latest) last = 0; // counted before this program was started again
            await ctx.Response.WriteAsync("retry: 2000\n\n");
            await ctx.Response.Body.FlushAsync();
            await foreach (var r in feed.Listen(me.Till!.Id, last, ctx.RequestAborted))
            {
                await ctx.Response.WriteAsync(r is null ? ": still here\n\n" : $"id: {r.Seq}\ndata: {JsonSerializer.Serialize(r, Json)}\n\n", ctx.RequestAborted);
                await ctx.Response.Body.FlushAsync(ctx.RequestAborted);
            }
        }).TillStaff();
    }

    /// <summary>How many antennas this till has, on whatever readers, what is wrong when none of them works, and, when it has none, which tills of the store do. Then a till can say why it reads nothing.</summary>
    private static async Task<object> ReaderOf(Db db, ReaderLinks links, Till till)
    {
        var all = (await Spot.Of(db, db.RfidReaders.Where(r => r.StoreId == till.StoreId && r.Active))).Where(x => x.Spot.Purpose == "till").ToList();
        var trouble = all.Where(x => x.Spot.TillId == till.Id).Select(x => links.State(x.Reader.Id) switch
        {
            { Kind: "problem", Text: var text } => text,
            { Missing: { } off } when off.Contains(x.Spot.Antenna) => $"No antenna is connected to port {x.Spot.Antenna} of {x.Reader.Name}.",
            _ => null,
        }).ToList();
        var others = trouble.Count > 0 ? [] : all.Select(x => x.Spot.TillId).Distinct().ToList();
        return new
        {
            Here = trouble.Count,
            Problem = trouble.Count > 0 && trouble.All(t => t is not null) ? trouble[0] : null,
            At = await db.Tills.AsNoTracking().Where(t => others.Contains(t.Id)).OrderBy(t => t.Name).Select(t => t.Name).ToArrayAsync(),
        };
    }

    private static T Read<T>(TillEvent e) => e.Data.Deserialize<T>(Json) ?? throw new JsonException();

    /// <summary>Nobody starts to sell in a store that is switched off. Sales that a till there still has to send are taken.</summary>
    private static async Task NeedOpenStore(Db db, Till t)
    {
        var s = await db.Stores.Where(s => s.Id == t.StoreId).Select(s => new { s.Name, s.Active }).FirstAsync();
        if (!s.Active) throw new Refuse("store.off", $"{t.Name} belongs to {s.Name}, and that store is switched off.", 403);
    }

    private static async Task<User> ByPin(Db db, Current me, SignInService signIn, string? staffCode, string? pin, string how)
    {
        var code = (staffCode ?? "").Trim();
        var storeId = me.Till!.StoreId;
        var u = await signIn.Check(await db.Users.Include(u => u.Role).FirstOrDefaultAsync(u => u.StaffCode == code && u.RemovedAt == null), pin ?? "", x => x.PinHash, how);
        // Said only once the PIN is right, so a till never tells a stranger who works where.
        if (u.StoreId is { } own && own != storeId)
        {
            var names = await db.Stores.Where(s => s.Id == own || s.Id == storeId).ToDictionaryAsync(s => s.Id, s => s.Name);
            throw new Refuse("till.otherstore", $"You work at {names[own]}, and this till belongs to {names[storeId]}. Use a till at your own store.", 403);
        }
        return u;
    }
}
