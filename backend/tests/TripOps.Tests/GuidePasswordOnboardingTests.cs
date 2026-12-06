using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using TripOps.Service.Accounts;

namespace TripOps.Tests;

public sealed partial class BookingFlowTests
{
    [Fact]
    public async Task GuidePasswordOnboarding_TracksTemporaryPasswordsAndKeepsOnlyTheNewSession()
    {
        using var app = new App(builder => builder.ConfigureAppConfiguration((_, config) =>
            config.AddInMemoryCollection(new Dictionary<string, string?> { ["GuidePassword:EnforceOnboarding"] = "true" })));
        await app.Initialize();

        const string bookings = "/api/v1/guide/bookings";
        const string me = "/api/v1/auth/me";
        const string password = "/api/v1/me/password";
        const string login = "/api/v1/auth/login";
        using var existing = await app.Client("guide1@example.test");
        Assert.Equal(HttpStatusCode.OK, (await existing.GetAsync(bookings)).StatusCode);
        using var agency = await app.Client("agency1@example.test");
        var created = await CreateGuide(agency);
        using var guide = Anonymous(app);
        var firstLogin = await Read<JsonElement>(await guide.PostAsJsonAsync(login, new { email = created.Email, password = "GuidePass123!" }));
        Assert.True(firstLogin.GetProperty("mustChangePassword").GetBoolean());
        Assert.True((await guide.GetFromJsonAsync<JsonElement>(me)).GetProperty("mustChangePassword").GetBoolean());
        using var blocked = await guide.GetAsync(bookings);
        Assert.Equal(HttpStatusCode.Forbidden, blocked.StatusCode);
        Assert.Equal("PASSWORD_CHANGE_REQUIRED",
            (await blocked.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        Assert.Equal(HttpStatusCode.OK, (await guide.GetAsync("/api/v1/guide/app")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await guide.PutAsJsonAsync(password,
            new ChangePasswordRequest("Incorrect!", "NewGuide234!", "NewGuide234!"))).StatusCode);

        using var otherPendingSession = Anonymous(app);
        (await otherPendingSession.PostAsJsonAsync(login, new { email = created.Email, password = "GuidePass123!" }))
            .EnsureSuccessStatusCode();
        (await guide.PutAsJsonAsync(password, new ChangePasswordRequest("GuidePass123!", "NewGuide234!", "NewGuide234!")))
            .EnsureSuccessStatusCode();
        Assert.False((await guide.GetFromJsonAsync<JsonElement>(me)).GetProperty("mustChangePassword").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, (await guide.GetAsync(bookings)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await otherPendingSession.GetAsync(me)).StatusCode);

        using var reportOnOldSession = Anonymous(app);
        (await reportOnOldSession.PostAsJsonAsync(login, new { email = created.Email, password = "NewGuide234!" })).EnsureSuccessStatusCode();
        (await agency.PutAsJsonAsync($"/api/v1/agency/guides/{created.Id}/password",
            new ChangeGuidePasswordRequest("AgencyPass345!", "AgencyPass345!"))).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Unauthorized, (await reportOnOldSession.GetAsync(me)).StatusCode);
        var resetLogin = await Read<JsonElement>(await guide.PostAsJsonAsync(login, new { email = created.Email, password = "AgencyPass345!" }));
        Assert.True(resetLogin.GetProperty("mustChangePassword").GetBoolean());
        (await guide.PutAsJsonAsync(password, new ChangePasswordRequest("AgencyPass345!", "PrivatePass456!", "PrivatePass456!")))
            .EnsureSuccessStatusCode();
        Assert.False((await guide.GetFromJsonAsync<JsonElement>(me)).GetProperty("mustChangePassword").GetBoolean());
    }
}
