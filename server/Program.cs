using System.Net;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using SmaRetail.Data;
using SmaRetail.Endpoints;
using SmaRetail.Security;
using SmaRetail.Services;

// A published copy keeps its pages and data beside the program, whatever folder it is started from.
var beside = File.Exists(Path.Combine(AppContext.BaseDirectory, "wwwroot", "index.html")) ? AppContext.BaseDirectory : null;
var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = args, ContentRootPath = beside });
builder.WebHost.ConfigureKestrel(k =>
{
    k.AddServerHeader = false;
    k.Limits.MaxRequestBodySize = 2 * 1024 * 1024;
});

var dataDir = Path.GetFullPath(builder.Configuration["DataDir"] ?? "shop-data", builder.Environment.ContentRootPath);
Directory.CreateDirectory(dataDir);
// "Database" alone names another database on the same server: for a test copy beside the real one.
var place = new SqlConnectionStringBuilder(builder.Configuration.GetConnectionString("SmaRetail")) { ApplicationName = "SMA Retail" };
if (builder.Configuration["Database"] is { Length: > 0 } other) place.InitialCatalog = other;
var where = new DatabasePlace(place.ToString(), Path.Combine(dataDir, "backups"));

// For handhelds on the shop's own network. Off unless the setting names an address.
var handhelds = new Handhelds(dataDir, builder.Configuration[Handhelds.Setting]);
builder.Services.AddSingleton(handhelds);
if (handhelds.On)
{
    builder.WebHost.UseUrls([.. (builder.Configuration["Urls"] ?? "http://localhost:5280").Split(';', StringSplitOptions.RemoveEmptyEntries), handhelds.Listen]);
    builder.WebHost.ConfigureKestrel(k => k.ConfigureHttpsDefaults(h => h.ServerCertificate = handhelds.Certificate(k.ApplicationServices.GetRequiredService<IDataProtectionProvider>())));
    builder.Configuration["AllowedHosts"] = string.Join(';', [builder.Configuration["AllowedHosts"], .. handhelds.Hosts()]);
}

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<Versions>();
builder.Services.AddSingleton<RfidFeed>();
builder.Services.AddSingleton<ReadingNow>();
builder.Services.AddSingleton(new SetupCode(dataDir));
builder.Services.AddSingleton(where);
builder.Services.AddDbContext<Db>(o => Db.Use(o, where.Connection));
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<Current>();
builder.Services.AddScoped<Audit>();
builder.Services.AddScoped<SettingsStore>();
builder.Services.AddScoped<StockService>();
builder.Services.AddScoped<Numbers>();
builder.Services.AddScoped<SalesService>();
builder.Services.AddScoped<RfidService>();
builder.Services.AddScoped<ClientService>();
builder.Services.AddScoped<InvoiceService>();
builder.Services.AddScoped<SignInService>();
builder.Services.AddScoped<BackupService>();
builder.Services.AddHostedService<NightlyBackup>();
builder.Services.AddSingleton<ReaderLinks>();
builder.Services.AddHostedService(s => s.GetRequiredService<ReaderLinks>());
var sealing = builder.Services.AddDataProtection().SetApplicationName("SmaRetailV2").PersistKeysToFileSystem(new DirectoryInfo(Path.Combine(dataDir, "keys")));
if (OperatingSystem.IsWindows()) sealing.ProtectKeysWithDpapi(protectToLocalMachine: true); // a copied folder cannot be opened on another computer
builder.Services.AddHsts(o => { o.MaxAge = TimeSpan.FromDays(365); o.IncludeSubDomains = false; });
builder.Services.AddResponseCompression(); // plain HTTP only by default, so HTTPS pages keep their secrets uncompressed

// Slows down guessing. The account lock-out stops it.
var signInsPerMinute = builder.Configuration.GetValue("SignInsPerMinute", 20);
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.OnRejected = async (c, ct) => await c.HttpContext.Response.WriteAsJsonAsync(new { status = 429, code = "slow.down", title = "Too many tries. Wait a minute and try again." }, ct);
    static string Who(HttpContext c) => c.Connection.RemoteIpAddress?.ToString() ?? "";
    o.AddPolicy("signin", c => RateLimitPartition.GetFixedWindowLimiter(Who(c), _ => new() { PermitLimit = signInsPerMinute, Window = TimeSpan.FromMinutes(1) }));
    o.AddPolicy("reader", c => RateLimitPartition.GetFixedWindowLimiter(c.Request.Headers["X-Reader-Key"].ToString() is { Length: > 0 and <= 100 } k ? k : Who(c), _ => new() { PermitLimit = 1200, Window = TimeSpan.FromMinutes(1) }));
    o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(c => RateLimitPartition.GetFixedWindowLimiter(Who(c), _ => new() { PermitLimit = 3000, Window = TimeSpan.FromMinutes(1) }));
});

// Behind IIS or another proxy on this same machine, trust what it says about the caller and HTTPS.
builder.Services.Configure<ForwardedHeadersOptions>(o => o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto);

var app = builder.Build();

app.UseForwardedHeaders();
app.Use((ctx, next) => { Common.SecurityHeaders(ctx); return next(ctx); });
app.Use((ctx, next) => Common.HandleErrors(ctx, next, app.Logger));

// HTTPS everywhere, with no switch to turn it off. The only exception is this computer talking to itself.
app.UseHsts();
app.Use((ctx, next) =>
{
    var local = ctx.Connection.RemoteIpAddress is null || IPAddress.IsLoopback(ctx.Connection.RemoteIpAddress);
    var localName = ctx.Request.Host.Host is "localhost" or "127.0.0.1" or "[::1]";
    if (ctx.Request.IsHttps || (local && localName)) return next(ctx);
    if (!HttpMethods.IsGet(ctx.Request.Method) || ctx.Request.Path.StartsWithSegments("/api")) throw new Refuse("https.needed", "Use the https:// address.", 403);
    ctx.Response.Redirect($"https://{ctx.Request.Host.Host}{ctx.Request.PathBase}{ctx.Request.Path}{ctx.Request.QueryString}", permanent: true, preserveMethod: true);
    return Task.CompletedTask;
});

app.UseResponseCompression();
// Next.js names the page for /stock "stock.html".
app.Use((ctx, next) =>
{
    var path = ctx.Request.Path.Value ?? "";
    if ((HttpMethods.IsGet(ctx.Request.Method) || HttpMethods.IsHead(ctx.Request.Method)) && path.Length > 1 && !Path.HasExtension(path) && !ctx.Request.Path.StartsWithSegments("/api")
        && app.Environment.WebRootFileProvider.GetFileInfo(path.TrimEnd('/') + ".html").Exists) ctx.Request.Path = path.TrimEnd('/') + ".html";
    return next(ctx);
});
app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = c => c.Context.Response.Headers.CacheControl = c.Context.Request.Path.StartsWithSegments("/_next/static") ? "public, max-age=31536000, immutable" : "no-cache",
});
app.UseRouting();
app.UseRateLimiter();
app.UseMiddleware<AccessMiddleware>();

var api = app.MapGroup("/api").AddEndpointFilter(Common.InTransaction);
api.MapGet("/health", async (Db db) => await db.Database.CanConnectAsync() ? Results.Ok(new { status = "ok" }) : Results.StatusCode(503)).Open();
AuthEndpoints.Map(api);
TillEndpoints.Map(api);
CatalogEndpoints.Map(api);
StockEndpoints.Map(api);
RfidEndpoints.Map(api);
MoneyEndpoints.Map(api);
InvoiceEndpoints.Map(api);
BrowseEndpoints.Map(api);
CustomerOrderEndpoints.Map(api);
ReportEndpoints.Map(api);
NoticeEndpoints.Map(api);
AdminEndpoints.Map(api);
app.MapFallback("/api/{**rest}", () => Results.NotFound()).Open();
app.MapFallback(async ctx =>
{
    ctx.Response.StatusCode = 404;
    ctx.Response.Headers.CacheControl = "no-cache";
    var page = app.Environment.WebRootFileProvider.GetFileInfo("404.html");
    if (!page.Exists) return;
    ctx.Response.ContentType = "text/html; charset=utf-8";
    await ctx.Response.SendFileAsync(page);
});

try { await where.WaitUntilUp(app.Logger); }
catch (SqlException e)
{
    app.Logger.LogCritical("SQL Server does not answer at {Server}. In Windows, open Services and start SQL Server. {Problem}", where.Server, e.Message);
    Environment.ExitCode = 1;
    return;
}
if (args is ["--restore", var file]) { if (!await BackupService.Restore(file, where)) Environment.ExitCode = 1; return; }

using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<Db>();
    await db.Database.MigrateAsync();
    SqlConnection.ClearAllPools(); // a new database got its own sort order just now, and connections from before that no longer fit
    if (args is ["--rescue", var who])
    {
        Console.WriteLine(await scope.ServiceProvider.GetRequiredService<SignInService>().Rescue(who) is { } once
            ? $"One-time password for {who}: {once}\nStart the server, sign in with it and choose a new password." : $"There is nobody with the user name {who}.");
        return;
    }
    if (args.Contains("--demo") && !await db.Users.AnyAsync())
        app.Logger.LogInformation("Demo shop ready. Sign-in details are in {File}", await Seed.Demo(scope.ServiceProvider, dataDir));
    if (await scope.ServiceProvider.GetRequiredService<RfidService>().SettleAll() is > 0 and var made)
        app.Logger.LogInformation("{Count} EPCs made for pieces in stock that had none", made);
    if (!await db.Users.AnyAsync())
        app.Logger.LogWarning("First start. Open the page and enter this setup code: {Code}", scope.ServiceProvider.GetRequiredService<SetupCode>().Issue());
}

await app.RunAsync();

public partial class Program;
