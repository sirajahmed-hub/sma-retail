using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Endpoints;
using SmaRetail.Security;

namespace SmaRetail.Services;

/// <summary>What the Client Entry window sends, from the office and from a till. Anything left out stays as it was.</summary>
/// <param name="Name">For anything that knows only one name. A client's is split into first and last name; a supplier's is the company.</param>
/// <param name="Code">Suppliers only: the short code.</param>
/// <param name="Contact">Suppliers only: the person to ask for, as one name.</param>
public record ClientBody(string? Name = null, string? FirstName = null, string? LastName = null, string? Title = null, string? Company = null,
    string? Address1 = null, string? Address2 = null, string? City = null, string? State = null, string? Zip = null, string? Country = null,
    string? Phone = null, string? Ext = null, string? Fax = null, string? Mobile = null, string? Email = null, string? Website = null, string? ClientType = null,
    string? Birthday = null, string? LastMailing = null, bool? Flagged = null, bool? ExemptTax1 = null, bool? ExemptTax2 = null, int? PriceLevel = null, int? DiscountBp = null,
    string? AccountNo = null, long? CreditLimit = null, long? Points = null, string? Expiry = null, string? Picture = null, string? ShipTo = null, string? Notes = null, bool? Active = null,
    string? Code = null, string? Contact = null);

/// <summary>Clients and suppliers. Retail Plus had one window for both, and so one set of rules serves the office and the till.</summary>
public sealed partial class ClientService(Db db, Numbers numbers, Audit audit, Current me, TimeProvider clock)
{
    private const int BiggestPicture = 150_000;
    /// <summary>An item's picture is a thumbnail of about 2 KB, and never more than 5 KB: there can be millions of items.</summary>
    public const int BiggestThumbnail = 5 * 1024;

    public async Task<Customer> Add(ClientBody b)
    {
        var c = new Customer { Number = await numbers.Next<Customer>(x => x.Number) };
        for (var n = c.Number; ; n++) // the account number follows the customer number, unless someone has typed that one already
            if (!await db.Customers.AnyAsync(x => x.AccountNo == n.ToString())) { c.AccountNo = n.ToString(); break; }
        await Fill(c, b, isNew: true);
        db.Customers.Add(c);
        await Keep(c.Id, b.Picture);
        await audit.Write("customer.added", c.Name, Terms(c), me.Till?.StoreId);
        return c;
    }

    public async Task<Customer> Change(Guid id, ClientBody b)
    {
        var c = await db.Customers.FindAsync(id) ?? throw Refuse.NotFound("That customer");
        var before = Terms(c);
        await Fill(c, b, isNew: false);
        await Keep(c.Id, b.Picture);
        await audit.Write("customer.changed", c.Name, Terms(c) is var after && after == before ? "" : $"{before} to {after}", me.Till?.StoreId);
        return c;
    }

    public async Task<Supplier> AddSupplier(ClientBody b)
    {
        var s = new Supplier();
        await Fill(s, b);
        db.Suppliers.Add(s);
        await Keep(s.Id, b.Picture);
        await audit.Write("supplier.added", s.Name);
        return s;
    }

    public async Task<Supplier> ChangeSupplier(Guid id, ClientBody b)
    {
        var s = await db.Suppliers.FindAsync(id) ?? throw Refuse.NotFound("That supplier");
        await Fill(s, b);
        await Keep(s.Id, b.Picture);
        await audit.Write("supplier.changed", s.Name);
        return s;
    }

    /// <summary>Saves, replaces or removes a photo. Null leaves it as it is, and "" removes it.</summary>
    public static async Task Keep(Db db, Guid owner, string? picture, int most = BiggestPicture)
    {
        if (picture is null) return;
        var data = picture == "" ? [] : Picture(picture, most);
        var kept = await db.Photos.FindAsync(owner);
        if (picture == "") { if (kept is not null) db.Photos.Remove(kept); }
        else if (kept is null) db.Photos.Add(new Photo { OwnerId = owner, Data = data, ChangedAt = DateTime.UtcNow });
        else (kept.Data, kept.ChangedAt) = (data, DateTime.UtcNow);
    }

    private static byte[] Picture(string address, int most)
    {
        static Refuse Big() => new("photo.big", "That picture is too big to keep. Refresh this page, so that it makes pictures small, and choose it again.");
        if (address.Length > most * 4L / 3 + 40) throw Big();
        var data = new byte[address.Length];
        if (!PhotoData().IsMatch(address) || !Convert.TryFromBase64String(address[(address.IndexOf(',') + 1)..], data, out var size) || Photo.Kind(data[..size]) is null)
            throw new Refuse("photo.kind", "That picture cannot be used. Choose a JPG or PNG photo.");
        return size > most ? throw Big() : data[..size];
    }

    private Task Keep(Guid owner, string? picture) => Keep(db, owner, picture);

    private static string Terms(Customer c) =>
        $"Credit limit {Money.Show(c.CreditLimit)}, price level {c.PriceLevel}, discount {c.DiscountBp / 100m:0.##}%" + (c.ExemptTax1 ? ", free of Tax 1" : "") + (c.ExemptTax2 ? ", free of Tax 2" : "");

    private static string Text(string? value, string now, string what, int max) => value is null ? now : Common.Text(value, what, max, false);

    private static (string? First, string? Last) Split(string? one)
    {
        if (one is null) return (null, null);
        var whole = Common.Text(one, "The name", 120, false);
        var at = whole.IndexOf(' ');
        return at < 0 ? (whole, "") : (whole[..at], whole[(at + 1)..].Trim());
    }

    private async Task Fill(Customer c, ClientBody b, bool isNew)
    {
        // What decides how much a client pays or owes is not for every cashier to set.
        if (!me.Can(Perm.Customers))
        {
            if ((b.PriceLevel ?? c.PriceLevel) != c.PriceLevel || (b.DiscountBp ?? c.DiscountBp) != c.DiscountBp || (b.ExemptTax1 ?? c.ExemptTax1) != c.ExemptTax1 || (b.ExemptTax2 ?? c.ExemptTax2) != c.ExemptTax2
                || (b.CreditLimit ?? c.CreditLimit) != c.CreditLimit || (b.Points ?? c.Points) != c.Points || (b.AccountNo ?? c.AccountNo) != c.AccountNo || (b.Active ?? c.Active) != c.Active)
                throw new Refuse("auth.denied", "Your role does not allow changing a customer's price level, discount, tax or credit. Ask a supervisor.", 403);
        }
        var (first, last) = b.FirstName is null && b.LastName is null && b.Name is { Length: > 0 } ? Split(b.Name) : (b.FirstName, b.LastName);
        Fill(c, b, first, last);
        c.Name = $"{c.FirstName} {c.LastName}".Trim() is { Length: > 0 } person ? person : c.Company;
        if (c.Name == "") throw new Refuse("field.required", "Enter a name or a company.");
        c.ShipTo = Text(b.ShipTo, c.ShipTo, "The ship-to address", 400);
        c.Expiry = Text(b.Expiry, c.Expiry, "The expiry", 5);
        if (c.Expiry != "" && !MonthYear().IsMatch(c.Expiry)) throw new Refuse("customer.expiry", "Type the expiry as month and year, such as 08/27.");
        c.ExemptTax1 = b.ExemptTax1 ?? c.ExemptTax1;
        c.ExemptTax2 = b.ExemptTax2 ?? c.ExemptTax2;
        c.PriceLevel = (b.PriceLevel ?? c.PriceLevel) is >= 1 and <= 4 and var level ? level : throw new Refuse("customer.level", "Choose the regular price or Level 2, 3 or 4.");
        c.AccountNo = Text(b.AccountNo, c.AccountNo, "The account number", 20) is { Length: > 0 } no ? no : c.AccountNo;
        if (b.Points is { } points && points != c.Points)
        {
            if (points is < 0 or > 10_000_000) throw new Refuse("points.amount", "Reward points cannot be less than zero.");
            db.CustomerEntries.Add(new CustomerEntry { CustomerId = c.Id, Kind = "adjust", Points = points - c.Points, Note = "Changed in Client Entry", At = clock.GetUtcNow().UtcDateTime, UserId = me.UserId });
            await audit.Write("points.adjusted", c.Name, $"{points - c.Points:+#;-#}: Changed in Client Entry", me.Till?.StoreId);
            c.Points = points;
        }
        if (c.Phone != "" && (isNew || b.Phone is not null) && await db.Customers.AnyAsync(x => x.Phone == c.Phone && x.Id != c.Id)) throw new Refuse("customer.exists", "Another customer has that phone number.", 409);
        if (b.AccountNo is not null && await db.Customers.AnyAsync(x => x.AccountNo == c.AccountNo && x.Id != c.Id)) throw new Refuse("customer.account", "Another customer has that account number.", 409);
    }

    private async Task Fill(Supplier s, ClientBody b)
    {
        var (first, last) = b.FirstName is null && b.LastName is null ? Split(b.Contact) : (b.FirstName, b.LastName);
        Fill(s, b with { Company = b.Company ?? b.Name }, first, last);
        s.Contact = $"{s.FirstName} {s.LastName}".Trim();
        s.Name = s.Company != "" ? s.Company : s.Contact;
        if (s.Name == "") throw new Refuse("field.required", "Enter the supplier's company.");
        s.AccountNo = Text(b.AccountNo, s.AccountNo, "The account number", 20);
        var code = Text(b.Code, s.Code, "The code", 20).ToUpperInvariant();
        s.Code = code != "" ? code : $"S{await db.Suppliers.CountAsync() + 1:000}";
    }

    /// <summary>The columns clients and suppliers share.</summary>
    private void Fill(Party p, ClientBody b, string? first, string? last)
    {
        p.FirstName = Text(first, p.FirstName, "The first name", 60);
        p.LastName = Text(last, p.LastName, "The last name", 80);
        p.Title = Text(b.Title, p.Title, "The title", 30);
        p.Company = Text(b.Company, p.Company, "The company", 80);
        p.Address1 = Text(b.Address1, p.Address1, "The address", 100);
        p.Address2 = Text(b.Address2, p.Address2, "The address", 100);
        p.City = Text(b.City, p.City, "The city", 40);
        p.State = Text(b.State, p.State, "The state or province", 40);
        p.Zip = Text(b.Zip, p.Zip, "The zip or postal code", 15);
        p.Country = Text(b.Country, p.Country, "The country", 40);
        p.Phone = Text(b.Phone, p.Phone, "The phone", 30);
        p.Ext = Text(b.Ext, p.Ext, "The extension", 10);
        p.Fax = Text(b.Fax, p.Fax, "The fax", 30);
        p.Mobile = Text(b.Mobile, p.Mobile, "The mobile", 30);
        p.Email = Text(b.Email, p.Email, "The email", 120);
        p.Website = Text(b.Website, p.Website, "The web site", 120);
        p.ClientType = Text(b.ClientType, p.ClientType, "The type", 30);
        p.Notes = Text(b.Notes, p.Notes, "The notes", 4000);
        if (p.Email != "" && !p.Email.Contains('@')) throw new Refuse("customer.email", "That does not look like an email address.");
        // It becomes a link on the page, so it can only be a web address.
        if (p.Website != "" && !WebAddress().IsMatch(p.Website)) throw new Refuse("customer.website", "That does not look like a web address, such as www.example.com.");
        p.Birthday = Date(b.Birthday, p.Birthday, "The birthday");
        if (p.Birthday > DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime).AddDays(1)) throw new Refuse("customer.birthday", "The birthday is in the future.");
        p.LastMailing = Date(b.LastMailing, p.LastMailing, "The last mailing date");
        p.Flagged = b.Flagged ?? p.Flagged;
        p.DiscountBp = (b.DiscountBp ?? p.DiscountBp) is >= 0 and <= 10000 and var off ? off : throw new Refuse("customer.discount", "The usual discount is between 0 and 100 percent.");
        if (b.CreditLimit is { } limit) p.CreditLimit = Common.Amount(limit, "The credit limit");
        p.Active = b.Active ?? p.Active;
    }

    private static DateOnly? Date(string? value, DateOnly? now, string what) =>
        value is null ? now : value.Trim() == "" ? null : DateOnly.TryParseExact(value.Trim(), "yyyy-MM-dd", out var d) && d.Year >= 1900 ? d : throw new Refuse("field.date", $"{what} is not a date.");

    [GeneratedRegex(@"^(https?://)?[\w-]+(\.[\w-]+)+([/?#][^\s<>""]*)?$", RegexOptions.IgnoreCase)] private static partial Regex WebAddress();
    [GeneratedRegex(@"^(0[1-9]|1[0-2])/\d{2}$")] private static partial Regex MonthYear();
    [GeneratedRegex(@"^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$")] private static partial Regex PhotoData();

    /// <summary>The details a cashier sees in Client Entry. What a client owes, their photo and the shop's own notes stay in the office.</summary>
    public static object ForTill(Customer c) => new
    {
        c.Id, c.Number, c.Name, c.FirstName, c.LastName, c.Title, c.Company, c.Address1, c.Address2, c.City, c.State, c.Zip, c.Country, c.Phone, c.Ext, c.Fax, c.Mobile, c.Email, c.Website,
        c.ClientType, c.Birthday, c.PriceLevel, c.DiscountBp, c.Points, c.ExemptTax1, c.ExemptTax2, c.ShipTo, c.AccountNo, c.LastPurchase, CreditLeft = Math.Max(0, c.CreditLimit - c.Balance),
    };
}
