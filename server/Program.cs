using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);
var connection = builder.Configuration.GetConnectionString("Helpdesk")
    ?? throw new InvalidOperationException("Set ConnectionStrings__Helpdesk.");
builder.Services.AddSingleton(_ => NpgsqlDataSource.Create(connection));
builder.Services.AddSingleton<TicketStore>();
builder.Services.AddSingleton<PasswordHasher<string>>();
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(options =>
{
    options.Cookie.Name = "deskline.session";
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.HttpOnly = true;
    options.Cookie.SecurePolicy = builder.Configuration.GetValue<bool>("SecureCookies")
        ? CookieSecurePolicy.Always : CookieSecurePolicy.SameAsRequest;
    options.ExpireTimeSpan = TimeSpan.FromHours(8);
});
builder.Services.AddAuthorization(options => options.AddPolicy("Agent", policy => policy.RequireRole("agent")));

var app = builder.Build();
var store = app.Services.GetRequiredService<TicketStore>();
var passwords = app.Services.GetRequiredService<PasswordHasher<string>>();
var demo = builder.Configuration.GetValue<bool>("DemoMode");
await store.InitializeAsync(demo, passwords, app.Lifetime.ApplicationStopping);
app.UseAuthentication();
app.UseAuthorization();

var api = app.MapGroup("/api").AddEndpointFilter(async (context, next) =>
{
    var request = context.HttpContext.Request;
    if (!HttpMethods.IsGet(request.Method) && request.Headers["X-Deskline-Request"] != "1")
        return Results.BadRequest(new { message = "Missing request header." });
    return await next(context);
});

api.MapGet("/demo", () => Results.Ok(new { enabled = demo }));
api.MapPost("/login", async (Login input, HttpContext context, TicketStore store, CancellationToken ct) =>
{
    var username = input.Username?.Trim().ToLowerInvariant() ?? "";
    var password = input.Password ?? "";
    if (username.Length is < 1 or > 60 || password.Length is < 1 or > 128) return Results.Unauthorized();

    var account = await store.FindAccountAsync(username, demo, ct);
    if (account is null || passwords.VerifyHashedPassword(username, account.PasswordHash, password) == PasswordVerificationResult.Failed)
        return Results.Unauthorized();

    var identity = new ClaimsIdentity(
        [new(ClaimTypes.NameIdentifier, account.Id.ToString()), new(ClaimTypes.Name, account.Name), new(ClaimTypes.Role, account.Role)],
        CookieAuthenticationDefaults.AuthenticationScheme);
    await context.SignInAsync(new ClaimsPrincipal(identity));
    return Results.Ok(new Viewer(account.Id, account.Name, account.Role));
});

var signedIn = api.MapGroup("").RequireAuthorization();
signedIn.MapGet("/me", (ClaimsPrincipal user) => User(user));
signedIn.MapPost("/logout", async (HttpContext context) =>
{
    await context.SignOutAsync();
    return Results.NoContent();
});

signedIn.MapGet("/tickets", (ClaimsPrincipal user, TicketStore store, CancellationToken ct) =>
{
    var viewer = User(user);
    return store.ListAsync(viewer, ct);
});
signedIn.MapGet("/agents", (TicketStore store, CancellationToken ct) =>
    store.AgentsAsync(ct)).RequireAuthorization("Agent");

signedIn.MapGet("/tickets/{id:int}", async (int id, ClaimsPrincipal user, TicketStore store, CancellationToken ct) =>
    await store.DetailAsync(id, User(user), ct) is { } ticket ? Results.Ok(ticket) : Missing());

signedIn.MapPost("/tickets", async (NewTicket input, ClaimsPrincipal user, TicketStore store, CancellationToken ct) =>
{
    var subject = input.Subject?.Trim() ?? "";
    var description = input.Description?.Trim() ?? "";
    if (subject.Length is < 5 or > 100 || description.Length is < 10 or > 3000 ||
        !TicketStore.Categories.Contains(input.Category))
        return Bad("Enter a subject of 5–100 characters, a description of 10–3,000 characters and a valid category.");

    var id = await store.CreateAsync(User(user).Id, subject, description, input.Category!, ct);
    return Results.Created($"/api/tickets/{id}", new { id });
});

signedIn.MapPost("/tickets/{id:int}/replies", async (int id, Reply input, ClaimsPrincipal user, TicketStore store, CancellationToken ct) =>
{
    var body = input.Body?.Trim() ?? "";
    if (body.Length is < 1 or > 2000) return Bad("Write a reply of 1–2,000 characters.");
    return await store.ReplyAsync(id, User(user), body, ct) ? Results.NoContent() : Missing();
});

signedIn.MapPut("/tickets/{id:int}", async (int id, UpdateTicket input, ClaimsPrincipal user, TicketStore store, CancellationToken ct) =>
{
    if (!TicketStore.Statuses.Contains(input.Status) || !TicketStore.Priorities.Contains(input.Priority) ||
        input.Version < 1)
        return Bad("Provide a valid status, priority and version.");

    return await store.UpdateAsync(id, User(user).Id, input, ct) switch
    {
        UpdateResult.Missing => Missing(),
        UpdateResult.Stale => Results.Conflict(new { message = "Another agent changed this ticket. Reload it before saving." }),
        UpdateResult.InvalidAgent => Bad("Choose a support agent or leave the ticket unassigned."),
        _ => Results.NoContent()
    };
}).RequireAuthorization("Agent");

app.Run();

static Viewer User(ClaimsPrincipal user) =>
    new(int.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!), user.Identity!.Name!,
        user.FindFirstValue(ClaimTypes.Role)!);
static IResult Missing() => Results.NotFound(new { message = "Ticket not found." });
static IResult Bad(string message) => Results.BadRequest(new { message });

record Login(string? Username, string? Password);
record Viewer(int Id, string Name, string Role)
{
    public bool IsAgent => Role == "agent";
}
record NewTicket(string? Subject, string? Description, string? Category);
record Reply(string? Body);
record UpdateTicket(string? Status, string? Priority, int? AssigneeId, int Version);
