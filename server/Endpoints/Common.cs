using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Security;

namespace SmaRetail.Endpoints;

/// <summary>Marks an endpoint that looks after its own transactions.</summary>
public sealed record OwnTransaction;

public static class Common
{
    /// <summary>The words of a search. An item is shown as "Bath soap, Rose", so a comma separates words too.</summary>
    public static string[] Words(string? q) => [.. (q ?? "").Split([' ', ',', '\t'], StringSplitOptions.RemoveEmptyEntries).Take(8)];

    /// <summary>Finds the text anywhere. Signs that mean something to LIKE are only signs here.</summary>
    public static string Like(string text) => "%" + text.Replace("[", "[[]").Replace("%", "[%]").Replace("_", "[_]") + "%";

    /// <summary>What was typed, as it would stand inside an EPC, or "" when it cannot be part of one.</summary>
    public static string EpcPart(string? q)
    {
        var s = new string([.. (q ?? "").Where(c => c is not (' ' or '-' or ':'))]).ToUpperInvariant();
        return s.Length <= 96 && s.All(char.IsAsciiHexDigitUpper) ? s : "";
    }

    /// <summary>What to look for among the pieces: part of an EPC, or part of a serial number.</summary>
    public static (string Epc, string Serial) PieceLike(string? q) => (EpcPart(q) is { Length: > 0 } part ? Like(part) : "-", Like((q ?? "").Trim()));

    /// <summary>
    /// Finds items by one thing only (<paramref name="by"/> is code for either of its printed codes, sku, barcode, name, dept, supplier or epc) or by anything. Each word must be found.
    /// When searching by anything, a word is looked for among the EPCs only if it is long enough to be a piece of one.
    /// </summary>
    public static IQueryable<Variant> Matching(this IQueryable<Variant> items, Db db, string? q, string? by = null)
    {
        if (by == "epc")
        {
            if (string.IsNullOrWhiteSpace(q)) return items;
            var (epc, serial) = PieceLike(q);
            return items.Where(v => db.RfidTags.Any(t => t.VariantId == v.Id && (EF.Functions.Like(t.Epc, epc) || EF.Functions.Like(t.Serial, serial))));
        }
        foreach (var w in Words(q))
        {
            var like = Like(w);
            if (by == "code") items = items.Where(v => EF.Functions.Like(v.Sku, like) || EF.Functions.Like(v.Barcode!, like));
            else if (by == "sku") items = items.Where(v => EF.Functions.Like(v.Sku, like));
            else if (by == "barcode") items = items.Where(v => EF.Functions.Like(v.Barcode!, like));
            else if (by == "dept") items = items.Where(v => db.Categories.Any(c => c.Id == v.Product!.CategoryId && EF.Functions.Like(c.Name, like)));
            else if (by == "supplier") items = items.Where(v => db.Suppliers.Any(s => s.Id == v.Product!.SupplierId && EF.Functions.Like(s.Name, like)));
            else if (by == "name") items = items.Where(v => EF.Functions.Like(v.Product!.Name, like) || EF.Functions.Like(v.Label, like));
            else if (EpcPart(w).Length >= 8)
                items = items.Where(v => EF.Functions.Like(v.Product!.Name, like) || EF.Functions.Like(v.Label, like) || EF.Functions.Like(v.Sku, like) || v.Barcode == w
                    || db.RfidTags.Any(t => t.VariantId == v.Id && (EF.Functions.Like(t.Epc, like) || t.Serial == w.ToUpper())));
            else
                items = items.Where(v => EF.Functions.Like(v.Product!.Name, like) || EF.Functions.Like(v.Label, like) || EF.Functions.Like(v.Sku, like) || v.Barcode == w || db.RfidTags.Any(t => t.VariantId == v.Id && t.Serial == w.ToUpper())
                    || db.Categories.Any(c => c.Id == v.Product!.CategoryId && EF.Functions.Like(c.Name, like)) || db.Suppliers.Any(s => s.Id == v.Product!.SupplierId && EF.Functions.Like(s.Name, like)));
        }
        return items;
    }

    /// <summary>Finds what begins with the text.</summary>
    public static string Start(string text) => Like(text.Trim())[1..];
    /// <summary>Finds a word that begins with the text, in " " + the words to look in.</summary>
    public static string Word(string text) => "% " + Start(text);

    /// <summary>
    /// How every search in the office answers: what begins with the typed letters comes alone. Only when nothing does, the next way counts, and at last everything that has the letters somewhere.
    /// So "sa" gives Sabroso and Safeguard, not everything with "sa" in the middle, and "sauce" still finds Ranch Sauce.
    /// </summary>
    public static async Task<IQueryable<T>> Best<T>(this IQueryable<T> all, params IQueryable<T>[] ways)
    {
        foreach (var way in ways) if (await way.AnyAsync()) return way;
        return all;
    }

    /// <summary>What a person types to find an item, a letter at a time. It goes by <paramref name="items"/>, so filter those first.</summary>
    public static async Task<IQueryable<Variant>> Typed(this IQueryable<Variant> items, Db db, string? q, string? by = null)
    {
        var all = items.Matching(db, q, by);
        var words = Words(q);
        if (words.Length == 0 || by is "epc" or "code") return all;
        var start = Start(q!);
        if (by is not (null or "" or "name")) return await all.Best(by switch
        {
            "sku" => all.Where(v => EF.Functions.Like(v.Sku, start)),
            "barcode" => all.Where(v => EF.Functions.Like(v.Barcode!, start)),
            "dept" => all.Where(v => db.Categories.Any(c => c.Id == v.Product!.CategoryId && EF.Functions.Like(c.Name, start))),
            _ => all.Where(v => db.Suppliers.Any(s => s.Id == v.Product!.SupplierId && EF.Functions.Like(s.Name, start))),
        });
        IQueryable<Variant> named = all, kept = all;
        foreach (var word in words.Select(Word))
        {
            named = named.Where(v => EF.Functions.Like(" " + v.Product!.Name, word) || EF.Functions.Like(" " + v.Label, word));
            kept = kept.Where(v => EF.Functions.Like(" " + v.Product!.Name, word) || db.Categories.Any(c => c.Id == v.Product!.CategoryId && EF.Functions.Like(" " + c.Name, word)) || db.Suppliers.Any(s => s.Id == v.Product!.SupplierId && EF.Functions.Like(" " + s.Name, word)));
        }
        return by == "name" ? await all.Best(all.Where(v => EF.Functions.Like(v.Product!.Name, start)), named)
            : await all.Best(all.Where(v => EF.Functions.Like(v.Product!.Name, start) || EF.Functions.Like(v.Sku, start)), named, kept);
    }

    /// <summary>
    /// Every change runs in one exclusive transaction: it is saved completely or not at all, and two
    /// changes never read the same "before" figure. Tills are told only after it is committed.
    /// </summary>
    /// <summary>One page of a list. The screen says how many rows it wants, never more than <paramref name="most"/>.</summary>
    public static IQueryable<T> Page<T>(this IQueryable<T> rows, int? page, int? size, int most)
    {
        var n = Math.Clamp(size ?? most, 1, most);
        return rows.Skip(Math.Clamp(page ?? 0, 0, int.MaxValue / most - 1) * n).Take(n);
    }

    public static async ValueTask<object?> InTransaction(EndpointFilterInvocationContext c, EndpointFilterDelegate next)
    {
        var http = c.HttpContext;
        if (HttpMethods.IsGet(http.Request.Method) || http.GetEndpoint()?.Metadata.GetMetadata<OwnTransaction>() is not null) return await next(c);
        var db = http.RequestServices.GetRequiredService<Db>();
        await using var tx = await db.BeginWrite();
        var result = await next(c);
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        db.Announce();
        return result;
    }

    /// <summary>Turns an expected refusal into a plain message, and anything else into a reference number.</summary>
    public static async Task HandleErrors(HttpContext ctx, RequestDelegate next, ILogger log)
    {
        try { await next(ctx); }
        catch (Refuse r) when (!ctx.Response.HasStarted) { await Problem(ctx, r.Status, r.Code, r.Message); }
        catch (BadHttpRequestException e) when (!ctx.Response.HasStarted) { await Problem(ctx, e.StatusCode, "request.invalid", "The request was not understood."); }
        catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested) { }
        catch (DbUpdateException e) when (!ctx.Response.HasStarted && e.InnerException is SqlException { Number: 2601 or 2627 })
        { await Problem(ctx, 409, "duplicate", "Something with the same name, code or number already exists."); }
        catch (DbUpdateException e) when (!ctx.Response.HasStarted && e.InnerException is SqlException { Number: 547 })
        { await Problem(ctx, 409, "in.use", "This is linked to something that does not exist, or is still in use."); }
        catch (SqlException e) when (!ctx.Response.HasStarted && e.Number == Db.Busy)
        { await Problem(ctx, 503, "busy", "The server is busy with a large change. Try again in a moment."); }
        catch (Exception e) when (!ctx.Response.HasStarted)
        {
            log.LogError(e, "Unexpected error {Reference} on {Method} {Path}", ctx.TraceIdentifier, ctx.Request.Method, ctx.Request.Path);
            await Problem(ctx, 500, "server.error", $"Something went wrong. Reference: {ctx.TraceIdentifier}");
        }
    }

    private static Task Problem(HttpContext ctx, int status, string code, string message)
    {
        ctx.Response.Clear();
        SecurityHeaders(ctx);
        ctx.Response.Headers.CacheControl = "no-store";
        ctx.Response.StatusCode = status;
        return ctx.Response.WriteAsJsonAsync(new { status, code, title = message }, options: null, contentType: "application/problem+json");
    }

    public static void SecurityHeaders(HttpContext ctx)
    {
        var h = ctx.Response.Headers;
        h.ContentSecurityPolicy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
        h.XFrameOptions = "DENY";
        h.XContentTypeOptions = "nosniff";
        h["Referrer-Policy"] = "no-referrer";
        h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
        h["Cross-Origin-Opener-Policy"] = "same-origin";
        h["Cross-Origin-Resource-Policy"] = "same-origin";
    }

    public static string Text(string? value, string what, int max = 120, bool required = true)
    {
        var t = (value ?? "").Trim();
        if (required && t == "") throw new Refuse("field.required", $"{what} is needed.");
        if (t.Length > max) throw new Refuse("field.long", $"{what} can be at most {max} characters.");
        return t;
    }

    public static long Amount(long value, string what, bool allowZero = true)
    {
        if (value < 0 || (!allowZero && value == 0) || value > 1_000_000_000_00) throw new Refuse("field.amount", $"{what} is not a sensible amount.");
        return value;
    }

    public static long Qty(long value, string what = "The quantity")
    {
        if (value is <= 0 or > 1_000_000_000) throw new Refuse("field.quantity", $"{what} must be more than zero.");
        return value;
    }
}
