using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Accounts;
using TripOps.Service.Tours;

namespace TripOps.Tests;

public sealed partial class TourFlowTests
{
    private const string Root = "/api/v1/agency/tours";
    private static readonly string RegionalDemoPassword = $"Demo-{Guid.NewGuid():N}aA1!";
    private sealed class TourImageCloudHandler : HttpMessageHandler
    {
        public int Calls { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            Assert.Equal("Basic", request.Headers.Authorization?.Scheme);
            var body = await request.Content!.ReadAsStringAsync(cancellationToken);
            Assert.Contains("tripops/tours/agency/", body);
            Assert.DoesNotContain("authenticated", body);
            return new HttpResponseMessage(HttpStatusCode.OK) {
                Content = JsonContent.Create(new { secure_url = $"https://res.cloudinary.com/test/image/upload/v1/tripops/tours/agency/image{Calls}.png" }) };
        }
    }
    private sealed class App : WebApplicationFactory<Program>
    {
        private readonly SqliteConnection connection = new("Data Source=:memory:");
        private readonly bool withCloudinary;
        public TourImageCloudHandler Cloud { get; } = new();
        private readonly string? sqlServer;
        // sqlServer != null => real SQL Server database (migrations applied); otherwise SQLite in-memory (EnsureCreated).
        public App(bool withCloudinary = false, string? sqlServer = null)
        {
            this.withCloudinary = withCloudinary; this.sqlServer = sqlServer;
            if (sqlServer is null) connection.Open();
        }
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Development");
            if (withCloudinary) builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> {
                ["OpenAI:ApiKey"] = "", ["Storage:UseLocal"] = "false", ["Cloudinary:CloudName"] = "test", ["Cloudinary:ApiKey"] = "test-key", ["Cloudinary:ApiSecret"] = "test-secret",
                ["RegionalDemo:Password"] = RegionalDemoPassword
            }));
            else builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> {
                ["OpenAI:ApiKey"] = "", ["Storage:UseLocal"] = "false", ["Cloudinary:CloudName"] = "", ["Cloudinary:ApiKey"] = "", ["Cloudinary:ApiSecret"] = "",
                ["RegionalDemo:Password"] = RegionalDemoPassword
            }));
            builder.ConfigureServices(services => {
                services.RemoveAll<IHostedService>();
                services.RemoveAll<DbContextOptions<TripOpsDbContext>>();
                services.RemoveAll<IDbContextOptionsConfiguration<TripOpsDbContext>>();
                services.AddDbContext<TripOpsDbContext>(o => { if (sqlServer is null) o.UseSqlite(connection); else o.UseSqlServer(sqlServer); });
                services.AddSingleton<IDataProtectionProvider>(new EphemeralDataProtectionProvider());
                if (withCloudinary) services.AddHttpClient<CloudinaryStorage>().ConfigurePrimaryHttpMessageHandler(() => Cloud);
            });
        }
        public async Task Initialize()
        {
            using var scope = Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<TripOpsDbContext>();
            if (sqlServer is null) await db.Database.EnsureCreatedAsync();
            else await db.Database.MigrateAsync();
            foreach (var (id, role) in new[] { ("agency", UserRole.TravelAgency), ("other", UserRole.TravelAgency),
                ("pending", UserRole.TravelAgency), ("provider", UserRole.Provider), ("customer", UserRole.Customer), ("admin", UserRole.Admin) })
            {
                var user = new User { Id = id, Name = id, Email = $"{id}@example.test", Role = role, Status = UserStatus.Active };
                user.PasswordHash = new PasswordHasher<User>().HashPassword(user, "TourTest123!");
                if (role is UserRole.TravelAgency or UserRole.Provider)
                    user.BusinessProfile = new BusinessProfile { UserId = id, BusinessName = id,
                        Status = id == "pending" ? BusinessProfileStatus.Pending : BusinessProfileStatus.Approved };
                db.Users.Add(user);
            }
            db.Services.AddRange(
                new Data.Entities.Service { Id = 101, ProviderId = "provider", Name = "Attraction", Category = ServiceCategory.Attraction, Status = ServiceStatus.Approved },
                new Data.Entities.Service { Id = 102, ProviderId = "provider", Name = "Hotel", Category = ServiceCategory.Hotel, Status = ServiceStatus.Approved },
                new Data.Entities.Service { Id = 103, ProviderId = "provider", Name = "Meal", Category = ServiceCategory.Fnb, Status = ServiceStatus.Approved },
                new Data.Entities.Service { Id = 104, ProviderId = "provider", Name = "Transport", Category = ServiceCategory.Transportation, Status = ServiceStatus.Approved },
                new Data.Entities.Service { Id = 105, ProviderId = "provider", Name = "Unreviewed active", Category = ServiceCategory.Attraction, Status = ServiceStatus.Active },
                new Data.Entities.Service { Id = 106, ProviderId = "provider", Name = "Hidden", Category = ServiceCategory.Attraction, Status = ServiceStatus.Hidden },
                new Data.Entities.Service { Id = 107, ProviderId = "provider", Name = "Suspended", Category = ServiceCategory.Attraction, Status = ServiceStatus.Suspended },
                new Data.Entities.Service { Id = 108, ProviderId = "provider", Name = "Draft", Category = ServiceCategory.Attraction, Status = ServiceStatus.Draft });
            if (sqlServer is null) await db.SaveChangesAsync();
            else
            {
                // These fixed fixture IDs are referenced by the tour scenarios.
                // SQL Server requires IDENTITY_INSERT on the same open connection.
                await db.Database.OpenConnectionAsync();
                await db.Database.ExecuteSqlRawAsync("SET IDENTITY_INSERT [dbo].[services] ON");
                try { await db.SaveChangesAsync(); }
                finally { await db.Database.ExecuteSqlRawAsync("SET IDENTITY_INSERT [dbo].[services] OFF"); }
            }
        }
        public async Task<HttpClient> Login(string id)
        {
            var client = CreateClient();
            var response = await client.PostAsJsonAsync("/api/v1/auth/login", new { email = $"{id}@example.test", password = "TourTest123!" });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return client;
        }
        public async Task Inspect(Func<TripOpsDbContext, Task> action)
        {
            using var scope = Services.CreateScope();
            await action(scope.ServiceProvider.GetRequiredService<TripOpsDbContext>());
        }
        protected override void Dispose(bool disposing) { base.Dispose(disposing); if (disposing) connection.Dispose(); }
    }
    private static TourConfiguration Complete(string name = "Da Lat tour") => new(name,
        Description: "Two day trip", Destination: "Da Lat", DurationDays: 2, DurationNights: 1,
        BasePrice: 1500000.5m, MinGuests: 2, MaxGuests: 30, CancellationPolicy: "Cancellation terms",
        Images: ["https://example.test/tour.jpg"],
        PricingTiers: [new("Child", 0, 11, 750000), new("Adult", 12, null, 1500000, 1)],
        Timelines: [new(1, "Arrival",
            Activities: [new("Gardens", EstimatedTime: TimeSpan.FromHours(9))],
            Meals: [new("lunch", "Restaurant"), new("lunch", "Alternative", IsDefault: false, PriceDifference: -10000)],
            Accommodations: [new("Hotel", "Da Lat"), new("Premium", "Da Lat", IsDefault: false, PriceDifference: 100000)]),
            new(2, "Departure")], ProvinceCodes: ["LAM_DONG"]);
    private static async Task<T> Read<T>(HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        Assert.True(response.StatusCode == expected, $"Expected {expected}, got {response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }
    private static Task<TourDto> Create(HttpClient agency, TourConfiguration? config = null) => CreateCore(agency, config ?? Complete());

    private static readonly byte[] TourPng=Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6ZAAAAABJRU5ErkJggg==");
    private static MultipartFormDataContent TourForm<T>(T payload,params byte[][] images)
    {
        var form=new MultipartFormDataContent();form.Add(new StringContent(JsonSerializer.Serialize(payload,new JsonSerializerOptions(JsonSerializerDefaults.Web))),"payload");
        foreach(var bytes in images) {var file=new ByteArrayContent(bytes);file.Headers.ContentType=new("image/png");form.Add(file,"images","tour.png");}
        return form;
    }
    [Fact]
    public async Task Tour_images_upload_only_with_save_and_thumbnail_order_is_preserved()
    {
        await using var app=new App(withCloudinary:true);await app.Initialize();using var agency=await app.Login("agency");using var customer=await app.Login("customer");using var anonymous=app.CreateClient();
        var configuration=Complete() with {Images=["upload:1","upload:0"]};
        using(var form=TourForm(configuration,TourPng,TourPng))Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.PostAsync(Root+"/with-images",form)).StatusCode);
        using(var form=TourForm(configuration,TourPng,TourPng))Assert.Equal(HttpStatusCode.Forbidden,(await customer.PostAsync(Root+"/with-images",form)).StatusCode);
        using(var form=TourForm(configuration,TourPng,"not an image"u8.ToArray()))Assert.Equal(HttpStatusCode.BadRequest,(await agency.PostAsync(Root+"/with-images",form)).StatusCode);
        Assert.Equal(0,app.Cloud.Calls);
        TourDto tour;
        using(var form=TourForm(configuration,TourPng,TourPng))tour=await Read<TourDto>(await agency.PostAsync(Root+"/with-images",form),HttpStatusCode.Created);
        Assert.Equal(2,app.Cloud.Calls);Assert.EndsWith("image2.png",tour.Configuration.Images![0]);Assert.EndsWith("image1.png",tour.Configuration.Images[1]);
        var images=tour.Configuration.Images;
        using(var form=TourForm(new UpdateTourRequest(tour.Revision,tour.Configuration with {Images=["upload:0",images[0]]},"Changed cover"),TourPng))tour=await Read<TourDto>(await agency.PutAsync($"{Root}/{tour.Id}/with-images",form));
        Assert.EndsWith("image3.png",tour.Configuration.Images![0]);Assert.Equal(images[0],tour.Configuration.Images[1]);
        tour=await Command(agency,tour,"publish");
        var visible=await Read<PublicTourDto>(await anonymous.GetAsync($"/api/v1/tours/{tour.Id}"));Assert.Equal(tour.Configuration.Images,visible.Configuration.Images);
        Assert.Equal(HttpStatusCode.MethodNotAllowed,(await agency.PostAsync(Root+"/images",TourForm(configuration,TourPng))).StatusCode);
    }
    [Fact]
    public async Task Tour_save_reports_missing_cloudinary_and_creates_no_record()
    {
        await using var app=new App();await app.Initialize();using var agency=await app.Login("agency");
        using var form=TourForm(Complete() with {Images=["upload:0"]},TourPng);
        Assert.Equal(HttpStatusCode.ServiceUnavailable,(await agency.PostAsync(Root+"/with-images",form)).StatusCode);
        await app.Inspect(async db=>Assert.Empty(await db.Tours.ToListAsync()));
    }
    [Fact]
    public async Task Private_tour_images_save_in_selected_version_and_customer_thumbnail_matches_shared_version()
    {
        await using var app=new App(withCloudinary:true);await app.Initialize();using var customer=await app.Login("customer");using var agency=await app.Login("agency");
        var request=await DesignRequest(customer);await Receive(agency,request.Id);var url=$"/api/v1/agency/tour-design-requests/{request.Id}";
        TourDto first;
        using(var form=TourForm(new SaveDesignTourInput(null,Complete("Shared v1") with {Images=["upload:0"]}),TourPng))first=await Read<TourDto>(await agency.PutAsync(url+"/tour-with-images",form));
        var shared=await Share(agency,request.Id,first);
        var second=await Read<TourDto>(await agency.PutAsJsonAsync(url+"/tour",new SaveDesignTourInput(shared.Revision,Complete("Private v2") with {Images=["https://example.test/private-v2.jpg"]},CreateNewVersion:true,Version:1)));
        var list=await Read<DesignRequestDto[]>(await customer.GetAsync("/api/v1/tour-design-requests"));var row=Assert.Single(list);
        Assert.Equal(first.Configuration.Images![0],row.SharedTourThumbnail);Assert.Equal("Shared v1",row.SharedTourName);Assert.Equal(1,row.CurrentVersion);
        Assert.Equal(HttpStatusCode.NotFound,(await customer.GetAsync($"/api/v1/tour-design-requests/{request.Id}/history")).StatusCode);
        Assert.Equal(2,(await Read<DesignRequestService.PlanHistory[]>(await agency.GetAsync(url+"/history"))).Length);
        var reshared=await Share(agency,request.Id,second);
        list=await Read<DesignRequestDto[]>(await customer.GetAsync("/api/v1/tour-design-requests"));
        Assert.Equal("https://example.test/private-v2.jpg",Assert.Single(list).SharedTourThumbnail);
    }
    private static async Task<TourDto> CreateCore(HttpClient agency, TourConfiguration config) =>
        await Read<TourDto>(await agency.PostAsJsonAsync(Root, config), HttpStatusCode.Created);
    private static async Task<TourDto> Command(HttpClient client, TourDto tour, string action, bool admin = false, string? reason = null) =>
        await Read<TourDto>(await client.PostAsJsonAsync($"{(admin ? "/api/v1/admin/tours" : Root)}/{tour.Id}/{action}", new TourCommand(tour.Revision, reason)));

    [Fact]
    public async Task Draft_persists_full_configuration_and_uses_authenticated_owner()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        var response = await agency.PostAsJsonAsync(Root, Complete());
        var tour = await Read<TourDto>(response, HttpStatusCode.Created);
        Assert.EndsWith($"/{tour.Id}", response.Headers.Location!.ToString());
        Assert.Equal("agency", tour.AgencyId); Assert.Equal("draft", tour.Status); Assert.Equal("hidden", tour.Visibility);
        Assert.Equal(1, tour.Version);
        Assert.Equal(1500001, tour.Configuration.BasePrice);
        var stored = (await agency.GetFromJsonAsync<TourDto>($"{Root}/{tour.Id}"))!;
        Assert.Equal(2, stored.Configuration.Timelines!.Length);
        Assert.Equal(-10000, stored.Configuration.Timelines[0].Meals![1].PriceDifference);
        Assert.Equal(12, stored.Configuration.PricingTiers![1].MinAge);
        await app.Inspect(async db => {
            Assert.Equal(4, await db.Services.CountAsync(s => s.Status == ServiceStatus.Approved));
            Assert.Equal(0, await db.BookingTimelines.CountAsync());
            Assert.Equal(0, await db.TourVersions.CountAsync());
            Assert.NotNull((await db.Tours.SingleAsync()).ConfigurationData);
        });
    }

    [Fact]
    public async Task Identity_roles_approval_ownership_and_mass_assignment_are_enforced()
    {
        await using var app = new App(); await app.Initialize(); using var anonymous = app.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsJsonAsync(Root, new { name = "Test" })).StatusCode);
        foreach (var role in new[] { "customer", "provider", "admin", "pending" })
        { using var client = await app.Login(role); Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync(Root, new { name = "Test" })).StatusCode); }
        using var agency = await app.Login("agency"); using var other = await app.Login("other");
        var tour = await Read<TourDto>(await agency.PostAsJsonAsync(Root, new { name = "Owned", agencyId = "other", status = "completed", visibility = "public", approvalStatus = "approved", version = 99 }), HttpStatusCode.Created);
        Assert.Equal("agency", tour.AgencyId); Assert.Equal("draft", tour.Status); Assert.Equal(1, tour.Version);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"{Root}/{tour.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PutAsJsonAsync($"{Root}/{tour.Id}", new UpdateTourRequest(1, Complete(), "Edit"))).StatusCode);
        foreach (var action in new[] { "publish", "hide", "duplicate" })
            Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsJsonAsync($"{Root}/{tour.Id}/{action}", new { revision = 1, name = "Copy", reason = "Change" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.DeleteAsync($"{Root}/{tour.Id}?revision=1")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"{Root}/{tour.Id}/versions/1")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsJsonAsync($"{Root}/{tour.Id}/versions/1/restore", new TourCommand(1, "Restore"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await agency.PostAsJsonAsync($"/api/v1/admin/tours/{tour.Id}/hide", new TourCommand(1, "Moderation"))).StatusCode);
    }

    [Fact]
    public async Task Manual_attraction_is_accepted_without_provider_service()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        var config = Complete() with { Timelines = [new(1, "Day", Activities: [new("Manual visit")])] };
        var response = await agency.PostAsJsonAsync(Root, config);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        await app.Inspect(async db => { Assert.Equal(1, await db.Tours.CountAsync()); Assert.Equal(0, await db.TourVersions.CountAsync()); });
    }

    [Theory]
    [InlineData("guestRange")] [InlineData("days")] [InlineData("ageOverlap")]
    [InlineData("defaultDelta")] [InlineData("noDefault")] [InlineData("time")]
    [InlineData("nightOverflow")] [InlineData("image")]
    public async Task Invalid_configuration_fails_without_persistence(string invalid)
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        var config = invalid switch {
            "guestRange" => Complete() with { MinGuests = 40, MaxGuests = 20 },
            "days" => Complete() with { Timelines = [new(1, "One"), new(1, "Duplicate")] },
            "ageOverlap" => Complete() with { PricingTiers = [new("Child", 0, 12, 1), new("Adult", 12, null, 2)] },
            "defaultDelta" => Complete() with { Timelines = [new(1, "Day", Meals: [new("lunch", "Meal", PriceDifference: 1)])] },
            "noDefault" => Complete() with { Timelines = [new(1, "Day", Meals: [new("lunch", "Meal", IsDefault: false)])] },
            "time" => Complete() with { Timelines = [new(1, "Day", Activities: [new("Visit", EstimatedTime: TimeSpan.FromDays(1))])] },
            "nightOverflow" => Complete() with { Timelines = [new(2, "Day", Accommodations: [new("Hotel", "City")])] },
            _ => Complete() with { Images = ["javascript:alert(1)"] }
        };
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PostAsJsonAsync(Root, config)).StatusCode);
        await app.Inspect(async db => Assert.Equal(0, await db.Tours.CountAsync()));
    }

    [Fact]
    public async Task Request_validation_and_incomplete_draft_submission_are_distinct()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        Assert.Equal(HttpStatusCode.BadRequest, (await agency.PostAsJsonAsync(Root, new { name = "", durationDays = 0 })).StatusCode);
        var tour = await Create(agency, new("Basic draft"));
        var validation = await agency.GetFromJsonAsync<TourValidationResult>($"{Root}/{tour.Id}/validation");
        Assert.False(validation!.IsValid);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PostAsJsonAsync($"{Root}/{tour.Id}/publish", new TourCommand(1))).StatusCode);
        await app.Inspect(async db => Assert.Equal(0, await db.TourVersions.CountAsync()));
    }

    [Fact]
    public async Task Ordinary_tour_publish_hide_edit_have_no_history_and_preserve_admin_moderation()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        using var admin = await app.Login("admin"); using var publicClient = app.CreateClient();
        var tour = await Create(agency);

        Assert.Equal(HttpStatusCode.NotFound, (await publicClient.GetAsync($"/api/v1/tours/{tour.Id}")).StatusCode);
        tour = await Command(agency, tour, "publish");
        Assert.Equal("completed", tour.Status); Assert.Equal("public", tour.Visibility);
        var queue = await admin.GetFromJsonAsync<TourPage<TourListItem>>("/api/v1/admin/tours"); Assert.Equal(1, queue!.Total);
        var adminDetail = await admin.GetFromJsonAsync<TourDto>($"/api/v1/admin/tours/{tour.Id}");
        Assert.Equal("agency", adminDetail!.Agency!.Id);
        Assert.Equal("agency", adminDetail.Agency.Name);
        Assert.Equal("agency@example.test", adminDetail.Agency.Email);
        var published = await publicClient.GetFromJsonAsync<PublicTourDto>($"/api/v1/tours/{tour.Id}"); Assert.Equal(tour.Id, published!.Id);
        Assert.Equal("agency", published.Agency!.Id);
        Assert.Equal("agency", published.Agency.Name);
        Assert.Equal("agency@example.test", published.Agency.Email);
        var publicBody = await (await publicClient.GetAsync($"/api/v1/tours/{tour.Id}")).Content.ReadAsStringAsync();
        Assert.DoesNotContain("reviewedBy", publicBody); Assert.DoesNotContain("rejectionReason", publicBody);
        Assert.Equal(HttpStatusCode.Conflict, (await agency.DeleteAsync($"{Root}/{tour.Id}?revision={tour.Revision}")).StatusCode);
        tour = await Command(agency, tour, "hide", reason: "Maintenance");
        Assert.Equal(HttpStatusCode.NotFound, (await publicClient.GetAsync($"/api/v1/tours/{tour.Id}")).StatusCode);
        tour = await Read<TourDto>(await agency.PutAsJsonAsync($"{Root}/{tour.Id}", new UpdateTourRequest(tour.Revision, Complete("New itinerary"), "Updated itinerary")));
        Assert.Equal("completed", tour.Status); Assert.Equal("hidden", tour.Visibility);
        Assert.Equal(1, tour.Version); Assert.Equal("New itinerary", tour.Configuration.Name);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.GetAsync($"{Root}/{tour.Id}/versions")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await agency.PostAsJsonAsync($"{Root}/{tour.Id}/versions/1/restore",new TourCommand(tour.Revision,"Not supported"))).StatusCode);
        await app.Inspect(async db => Assert.Equal(0, await db.TourVersions.CountAsync()));
    }

    [Fact]
    public async Task Tour_approval_routes_are_removed_and_agency_can_publish_without_admin()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency"); using var admin = await app.Login("admin");
        var tour = await Create(agency);
        Assert.Equal(HttpStatusCode.NotFound, (await agency.PostAsJsonAsync($"{Root}/{tour.Id}/submit", new TourCommand(1))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.PostAsJsonAsync($"/api/v1/admin/tours/{tour.Id}/approve", new TourCommand(1))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.PostAsJsonAsync($"/api/v1/admin/tours/{tour.Id}/reject", new TourCommand(1))).StatusCode);
        tour = await Command(agency, tour, "publish");
        Assert.Equal("public", tour.Visibility);
    }

    [Fact]
    public async Task Manual_departure_location_and_manual_meals_persist_through_edit_and_publish()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        using var publicClient = app.CreateClient();
        var manual = Complete() with {
            DepartureLocation = "  TP. Hồ Chí Minh  ",
            Timelines = [new(1, "Arrival",
                Meals: [new("breakfast", "Bánh mì Hòa Mã", "Bánh mì chảo"),
                    new("lunch", "Nhà hàng Hương Rừng", "Gà đồi, cơm lam"),
                    new("lunch", "Nhà hàng Trúc Lâm Viên", "Cơm niêu", IsDefault: false, PriceDifference: 50000),
                    new("dinner", "Lẩu gà lá é")]),
                new(2, "Departure")] };
        var tour = await Create(agency, manual);
        Assert.Equal("TP. Hồ Chí Minh", tour.Configuration.DepartureLocation);
        var stored = (await agency.GetFromJsonAsync<TourDto>($"{Root}/{tour.Id}"))!;
        var meals = stored.Configuration.Timelines![0].Meals!;
        Assert.Equal(4, meals.Length);
        Assert.All(meals, m => Assert.False(string.IsNullOrWhiteSpace(m.RestaurantName)));
        Assert.Contains(meals, m => m.RestaurantName == "Nhà hàng Trúc Lâm Viên" && !m.IsDefault && m.PriceDifference == 50000);

        tour = await Read<TourDto>(await agency.PutAsJsonAsync($"{Root}/{tour.Id}",
            new UpdateTourRequest(tour.Revision, stored.Configuration with { DepartureLocation = "Hà Nội" }, "Edit departure")));
        Assert.Equal("Hà Nội", tour.Configuration.DepartureLocation);
        Assert.Equal(4, tour.Configuration.Timelines![0].Meals!.Length);
        tour = await Command(agency, tour, "publish");
        Assert.Equal("public", tour.Visibility);
        var published = (await publicClient.GetFromJsonAsync<PublicTourDto>($"/api/v1/tours/{tour.Id}"))!;
        Assert.Equal("Hà Nội", published.Configuration.DepartureLocation);

        tour = await Read<TourDto>(await agency.PutAsJsonAsync($"{Root}/{tour.Id}",
            new UpdateTourRequest(tour.Revision, tour.Configuration with { DepartureLocation = "   " }, "Clear departure")));
        Assert.Null(tour.Configuration.DepartureLocation);
    }

    [Fact]
    public async Task Manual_tour_can_publish_when_provider_service_is_hidden()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        var tour = await Create(agency);
        await app.Inspect(async db => { (await db.Services.SingleAsync(s => s.Id == 101)).Status = ServiceStatus.Hidden; await db.SaveChangesAsync(); });
        Assert.Equal(HttpStatusCode.OK, (await agency.PostAsJsonAsync($"{Root}/{tour.Id}/publish", new TourCommand(tour.Revision))).StatusCode);
    }

    [Fact]
    public async Task Public_filters_exclude_private_and_suspended_agencies_and_page_deterministically()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency"); using var admin = await app.Login("admin"); using var client = app.CreateClient();
        var tour = await Create(agency); tour = await Command(agency, tour, "publish");
        await Create(agency, Complete("Unpublished"));
        var page = await client.GetFromJsonAsync<TourPage<TourListItem>>("/api/v1/tours?destination=Da%20Lat&maxPrice=2000000&headcount=10&pageSize=1");
        Assert.Equal(1, page!.Total); Assert.Equal(tour.Id, Assert.Single(page.Items).Id);
        Assert.Equal(0, (await client.GetFromJsonAsync<TourPage<TourListItem>>("/api/v1/tours?headcount=100"))!.Total);
        Assert.Equal(0, (await client.GetFromJsonAsync<TourPage<TourListItem>>("/api/v1/tours?maxPrice=1"))!.Total);
        tour = await Command(admin, tour, "hide", true, "Review public listing");
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/v1/tours/{tour.Id}")).StatusCode);
        tour = await Command(agency, tour, "publish");
        await app.Inspect(async db => { (await db.BusinessProfiles.SingleAsync(p => p.UserId == "agency")).Status = BusinessProfileStatus.Suspended; await db.SaveChangesAsync(); });
        Assert.Equal(0, (await client.GetFromJsonAsync<TourPage<TourListItem>>("/api/v1/tours"))!.Total);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/v1/tours/{tour.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await agency.GetAsync(Root)).StatusCode);
    }

    [Fact]
    public async Task Duplicate_and_soft_delete_do_not_copy_or_remove_history()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        var tour = await Create(agency);
        var copy = await Read<TourDto>(await agency.PostAsJsonAsync($"{Root}/{tour.Id}/duplicate", new DuplicateTourRequest("Copied tour")), HttpStatusCode.Created);
        Assert.NotEqual(tour.Code, copy.Code); Assert.NotEqual(tour.Id, copy.Id); Assert.Equal(1, copy.Version);
        Assert.Equal(HttpStatusCode.NoContent, (await agency.DeleteAsync($"{Root}/{tour.Id}?revision=1")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await agency.GetAsync($"{Root}/{tour.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity,(await agency.GetAsync($"{Root}/{tour.Id}/versions")).StatusCode);
        await app.Inspect(async db => {
            var deleted = await db.Tours.IgnoreQueryFilters().SingleAsync(t => t.Id == tour.Id);
            Assert.Equal(TourStatus.Deleted, deleted.Status); Assert.Equal(TourVisibility.Hidden, deleted.Visibility);
            Assert.Equal(0, await db.TourVersions.CountAsync(v => v.TourId == tour.Id));
            Assert.Equal(2, await db.TourTimelines.CountAsync(d => d.TourId == tour.Id));
        });
    }

    [Fact]
    public async Task Concurrent_writers_cannot_overwrite_history_or_configuration()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        var tour = await Create(agency);
        using var scope1 = app.Services.CreateScope(); using var scope2 = app.Services.CreateScope();
        // Both contexts load the same version before either writes.
        var firstDb = scope1.ServiceProvider.GetRequiredService<TripOpsDbContext>();
        var secondDb = scope2.ServiceProvider.GetRequiredService<TripOpsDbContext>();
        var first = await firstDb.Tours.SingleAsync(t => t.Id == tour.Id);
        var second = await secondDb.Tours.SingleAsync(t => t.Id == tour.Id);
        first.Revision++; first.Name = "First writer"; await firstDb.SaveChangesAsync();
        second.Revision++; second.Name = "Second writer";
        secondDb.TourVersions.Add(new TourVersion { TourId = tour.Id, VersionNumber = 2, SnapshotData = "{}" });
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => secondDb.SaveChangesAsync());
        await app.Inspect(async db => {
            Assert.Equal("First writer", (await db.Tours.SingleAsync()).Name);
            Assert.False(await db.TourVersions.AnyAsync(v => v.VersionNumber == 2));
        });
        Assert.Equal(HttpStatusCode.Conflict, (await agency.PutAsJsonAsync($"{Root}/{tour.Id}", new UpdateTourRequest(1, Complete(), "Stale"))).StatusCode);
    }

    [Fact]
    public async Task Ai_is_optional_and_unconfigured_boundary_writes_nothing()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        (await agency.PutAsJsonAsync("/api/v1/agency/subscription", new { active = true })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await agency.PostAsJsonAsync("/api/v1/agency/ai/itinerary-drafts", new AiDraftRequest("Da Lat", 2))).StatusCode);
        await app.Inspect(async db => Assert.Equal(0, await db.Tours.CountAsync()));
        Assert.False((await Create(agency)).IsAiGenerated);
    }

    [Fact]
    public async Task Agency_catalogue_returns_only_eligible_services_and_authoritative_provider_references()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        using var customer = await app.Login("customer");
        Assert.Equal(HttpStatusCode.Forbidden, (await customer.GetAsync("/api/v1/services")).StatusCode);
        var catalogue = await agency.GetFromJsonAsync<TourPage<TourServiceReference>>("/api/v1/services?category=hotel&pageSize=1");
        Assert.Equal(1, catalogue!.Total); Assert.Equal(102, Assert.Single(catalogue.Items).Id);
        var item = await agency.GetFromJsonAsync<TourServiceReference>("/api/v1/services/101");
        Assert.Equal("provider", item!.ProviderId);
        Assert.Equal(HttpStatusCode.NotFound, (await agency.GetAsync("/api/v1/services/105")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await agency.GetAsync("/api/v1/services?category=unknown")).StatusCode);
        await app.Inspect(async db => { (await db.Users.SingleAsync(u => u.Id == "provider")).Status = UserStatus.Inactive; await db.SaveChangesAsync(); });
        Assert.Equal(0, (await agency.GetFromJsonAsync<TourPage<TourServiceReference>>("/api/v1/services"))!.Total);
    }

    [Fact]
    public async Task Custom_tours_remain_private_even_with_complete_configuration()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        var tour = await Create(agency);
        await app.Inspect(async db => { (await db.Tours.SingleAsync()).IsRequest = true; await db.SaveChangesAsync(); });
        Assert.Equal(HttpStatusCode.Conflict, (await agency.PostAsJsonAsync($"{Root}/{tour.Id}/publish", new TourCommand(tour.Revision))).StatusCode);
        using var anonymous = app.CreateClient();
        Assert.Equal(HttpStatusCode.NotFound, (await anonymous.GetAsync($"/api/v1/tours/{tour.Id}")).StatusCode);
    }

    private sealed class DraftGenerator(TourConfiguration result) : IItineraryDraftGenerator
    {
        public Task<TourConfiguration> Generate(AiDraftRequest request, CancellationToken ct) => Task.FromResult(result);
    }

    [Fact]
    public async Task Ai_boundary_validates_generated_configuration_and_keeps_it_private()
    {
        await using var app = new App(); await app.Initialize();
        await using var configured = app.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.AddSingleton<IItineraryDraftGenerator>(new DraftGenerator(Complete()))));
        using var agency = configured.CreateClient();
        (await agency.PostAsJsonAsync("/api/v1/auth/login", new { email = "agency@example.test", password = "TourTest123!" })).EnsureSuccessStatusCode();
        (await agency.PutAsJsonAsync("/api/v1/agency/subscription", new { active = true })).EnsureSuccessStatusCode();
        var tour = await Read<TourDto>(await agency.PostAsJsonAsync("/api/v1/agency/ai/itinerary-drafts", new AiDraftRequest("Da Lat", 2)), HttpStatusCode.Created);
        Assert.True(tour.IsAiGenerated); Assert.Equal("draft", tour.Status); Assert.Equal("hidden", tour.Visibility);
        await using var invalid = app.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.AddSingleton<IItineraryDraftGenerator>(new DraftGenerator(Complete() with { Timelines = [new(1, "Day", Activities: [new("Invalid time", EstimatedTime: TimeSpan.FromDays(1))])] }))));
        using var invalidClient = invalid.CreateClient();
        (await invalidClient.PostAsJsonAsync("/api/v1/auth/login", new { email = "agency@example.test", password = "TourTest123!" })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await invalidClient.PostAsJsonAsync("/api/v1/agency/ai/itinerary-drafts", new AiDraftRequest("Da Lat", 2))).StatusCode);
        await app.Inspect(async db => Assert.Equal(1, await db.Tours.CountAsync()));
    }

    [Fact]
    public async Task Tour_multi_provinces_save_reload_edit_search_validation_and_legacy_compatibility()
    {
        await using var app = new App(); await app.Initialize();
        using var agency = await app.Login("agency");
        using var anonymous = app.CreateClient();

        // 1. Draft without provinces is allowed
        var draftWithoutProvinces = await Create(agency, Complete("Draft Without Provinces") with { ProvinceCodes = null });
        Assert.Equal("draft", draftWithoutProvinces.Status);
        Assert.Empty(draftWithoutProvinces.Configuration.ProvinceCodes ?? []);

        // 2. Validation and publish/complete reject missing provinces
        var validation = await agency.GetFromJsonAsync<TourValidationResult>($"{Root}/{draftWithoutProvinces.Id}/validation");
        Assert.False(validation!.IsValid);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PostAsJsonAsync($"{Root}/{draftWithoutProvinces.Id}/complete", new TourCommand(draftWithoutProvinces.Revision))).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PostAsJsonAsync($"{Root}/{draftWithoutProvinces.Id}/publish", new TourCommand(draftWithoutProvinces.Revision))).StatusCode);

        // 3. Invalid or duplicate province codes are rejected with 422
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PutAsJsonAsync($"{Root}/{draftWithoutProvinces.Id}",
            new UpdateTourRequest(draftWithoutProvinces.Revision, Complete() with { ProvinceCodes = ["UNKNOWN_PROVINCE"] }, "Invalid province"))).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PutAsJsonAsync($"{Root}/{draftWithoutProvinces.Id}",
            new UpdateTourRequest(draftWithoutProvinces.Revision, Complete() with { ProvinceCodes = ["LAM_DONG", "lam_dong"] }, "Duplicate province"))).StatusCode);

        // 4. Update with 2 provinces (LAM_DONG, KHANH_HOA) and free-text Destination
        var updated = await Read<TourDto>(await agency.PutAsJsonAsync($"{Root}/{draftWithoutProvinces.Id}",
            new UpdateTourRequest(draftWithoutProvinces.Revision, Complete("Đà Lạt - Nha Trang Liên Tuyến") with
            {
                Destination = "Đà Lạt - Nha Trang",
                ProvinceCodes = ["LAM_DONG", "KHANH_HOA"]
            }, "Add two provinces")));
        Assert.Equal(["LAM_DONG", "KHANH_HOA"], updated.Configuration.ProvinceCodes!);
        Assert.Equal("Đà Lạt - Nha Trang", updated.Configuration.Destination);

        var reloaded = await agency.GetFromJsonAsync<TourDto>($"{Root}/{updated.Id}");
        Assert.Equal(["LAM_DONG", "KHANH_HOA"], reloaded!.Configuration.ProvinceCodes!);

        // 5. Publish and search by each province code
        var published = await Read<TourDto>(await agency.PostAsJsonAsync($"{Root}/{updated.Id}/publish", new TourCommand(updated.Revision)));
        Assert.Equal("completed", published.Status);
        Assert.Equal("public", published.Visibility);

        var byLamDong = await anonymous.GetFromJsonAsync<TourPage<TourListItem>>("/api/v1/tours?provinceCode=LAM_DONG");
        Assert.Single(byLamDong!.Items);
        Assert.Equal(["LAM_DONG", "KHANH_HOA"], byLamDong.Items[0].ProvinceCodes!);

        var byKhanhHoa = await anonymous.GetFromJsonAsync<TourPage<TourListItem>>("/api/v1/tours?provinceCode=KHANH_HOA");
        Assert.Single(byKhanhHoa!.Items);

        var byDaNang = await anonymous.GetFromJsonAsync<TourPage<TourListItem>>("/api/v1/tours?provinceCode=DA_NANG");
        Assert.Empty(byDaNang!.Items);

        // 6. Edit province list (remove KHANH_HOA, add BINH_THUAN) and verify no orphan rows remain
        var editedProvinces = await Read<TourDto>(await agency.PutAsJsonAsync($"{Root}/{published.Id}",
            new UpdateTourRequest(published.Revision, published.Configuration with { ProvinceCodes = ["LAM_DONG", "BINH_THUAN"] }, "Swap Khanh Hoa for Binh Thuan")));
        Assert.Equal(["LAM_DONG", "BINH_THUAN"], editedProvinces.Configuration.ProvinceCodes!);
        await app.Inspect(async db =>
        {
            var rows = await db.TourProvinces.Where(p => p.TourId == published.Id).Select(p => p.ProvinceCode).OrderBy(c => c).ToListAsync();
            Assert.Equal(["BINH_THUAN", "LAM_DONG"], rows);
        });

        // 7. Legacy tour without provinces remains readable and editable, and requires provinces only on publish
        int legacyId = 0;
        await app.Inspect(async db =>
        {
            var legacy = new Tour
            {
                AgencyId = "agency",
                Code = "LEGACY-001",
                Name = "Legacy Da Lat Tour",
                Destination = "Đà Lạt",
                DurationDays = 1,
                DurationNights = 0,
                BasePrice = 900000,
                MinGuests = 2,
                MaxGuests = 20,
                CancellationPolicy = "Legacy policy",
                Status = TourStatus.Draft,
                Visibility = TourVisibility.Hidden,
                Version = 1,
                PricingTiers = [new TourPricingTier { AgencyId = "agency", Name = "Adult", MinAge = 0, MaxAge = 100, PricePerGuest = 900000 }],
                Timelines = [new TourTimeline { DayNumber = 1, Title = "Day 1" }]
            };
            db.Tours.Add(legacy);
            await db.SaveChangesAsync();
            legacyId = legacy.Id;
        });
        var legacyDto = await agency.GetFromJsonAsync<TourDto>($"{Root}/{legacyId}");
        Assert.Equal("Legacy Da Lat Tour", legacyDto!.Configuration.Name);
        Assert.Empty(legacyDto.Configuration.ProvinceCodes ?? []);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PostAsJsonAsync($"{Root}/{legacyId}/publish", new TourCommand(legacyDto.Revision))).StatusCode);
    }

    [Fact]
    public async Task Candidate_agencies_by_province_deduplicates_agency_with_multiple_matching_tours()
    {
        await using var app = new App(); await app.Initialize();
        using var agency = await app.Login("agency");
        using var other = await app.Login("other");

        // 'other' agency publishes 2 tours in LAM_DONG and leaves 1 as draft
        var otherTour1 = await Create(other, Complete("Other Tour 1") with { ProvinceCodes = ["LAM_DONG", "KHANH_HOA"] });
        await Read<TourDto>(await other.PostAsJsonAsync($"{Root}/{otherTour1.Id}/publish", new TourCommand(otherTour1.Revision)));

        var otherTour2 = await Create(other, Complete("Other Tour 2") with { ProvinceCodes = ["LAM_DONG"] });
        await Read<TourDto>(await other.PostAsJsonAsync($"{Root}/{otherTour2.Id}/publish", new TourCommand(otherTour2.Revision)));

        await Create(other, Complete("Other Draft Tour") with { ProvinceCodes = ["LAM_DONG"] });

        // 'agency' also publishes 2 tours in LAM_DONG
        var selfTour1 = await Create(agency, Complete("Self Tour 1") with { ProvinceCodes = ["LAM_DONG"] });
        await Read<TourDto>(await agency.PostAsJsonAsync($"{Root}/{selfTour1.Id}/publish", new TourCommand(selfTour1.Revision)));

        var selfTour2 = await Create(agency, Complete("Self Tour 2") with { ProvinceCodes = ["LAM_DONG", "DA_NANG"] });
        await Read<TourDto>(await agency.PostAsJsonAsync($"{Root}/{selfTour2.Id}/publish", new TourCommand(selfTour2.Revision)));

        // Query excluding self (default excludeSelf=true)
        var candidatesExcludingSelf = await agency.GetFromJsonAsync<CandidateAgencyDto[]>($"{Root}/candidate-agencies?provinceCode=LAM_DONG");
        var singleOther = Assert.Single(candidatesExcludingSelf!);
        Assert.Equal("other", singleOther.AgencyId);
        Assert.Equal(2, singleOther.MatchedTourCount);
        Assert.Equal(["LAM_DONG"], singleOther.MatchedProvinceCodes);

        // Query including self (excludeSelf=false) -> both agencies appear once each
        var candidatesIncludingSelf = await agency.GetFromJsonAsync<CandidateAgencyDto[]>($"{Root}/candidate-agencies?provinceCode=LAM_DONG&excludeSelf=false");
        Assert.Equal(2, candidatesIncludingSelf!.Length);
        Assert.Equal(2, candidatesIncludingSelf.Select(a => a.AgencyId).Distinct().Count());
    }

    // Reads tour_provinces with raw SQL (not through the EF navigation) so the assertion proves what is stored in the table.
    private static async Task<string[]> StoredProvinceRows(App app, int tourId)
    {
        string[] rows = [];
        await app.Inspect(async db => rows = await db.Database
            .SqlQuery<string>($"SELECT province_code AS Value FROM tour_provinces WHERE tour_id = {tourId} ORDER BY province_code").ToArrayAsync());
        return rows;
    }

    // Shared persistence scenario: runs on SQLite in-memory (always) and on a real SQL Server database (opt-in).
    private static async Task ProvincePersistenceScenario(App app)
    {
        await app.Initialize();
        using var agency = await app.Login("agency"); using var anonymous = app.CreateClient();

        // Create with two codes -> exactly two rows in tour_provinces.
        var tour = await Create(agency, Complete("Persisted provinces") with { ProvinceCodes = ["LAM_DONG", "KHANH_HOA"] });
        Assert.Equal(["KHANH_HOA", "LAM_DONG"], await StoredProvinceRows(app, tour.Id));
        Assert.Equal(["KHANH_HOA", "LAM_DONG"], (await agency.GetFromJsonAsync<TourDto>($"{Root}/{tour.Id}"))!.Configuration.ProvinceCodes!.Order(StringComparer.Ordinal).ToArray());

        // Stale version: nothing changes in the table (whole write is one SaveChanges transaction).
        Assert.Equal(HttpStatusCode.Conflict, (await agency.PutAsJsonAsync($"{Root}/{tour.Id}",
            new UpdateTourRequest(tour.Revision + 5, Complete() with { ProvinceCodes = ["DA_NANG"] }, "Stale"))).StatusCode);
        Assert.Equal(["KHANH_HOA", "LAM_DONG"], await StoredProvinceRows(app, tour.Id));

        // Invalid code: rejected, table unchanged.
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PutAsJsonAsync($"{Root}/{tour.Id}",
            new UpdateTourRequest(tour.Revision, Complete() with { ProvinceCodes = ["LAM_DONG", "NOT_A_PROVINCE"] }, "Invalid"))).StatusCode);
        Assert.Equal(["KHANH_HOA", "LAM_DONG"], await StoredProvinceRows(app, tour.Id));

        // Replace the set: old rows removed, new rows added.
        tour = await Read<TourDto>(await agency.PutAsJsonAsync($"{Root}/{tour.Id}",
            new UpdateTourRequest(tour.Revision, tour.Configuration with { ProvinceCodes = ["DA_NANG", "QUANG_NAM", "LAM_DONG"] }, "Replace provinces")));
        Assert.Equal(["DA_NANG", "LAM_DONG", "QUANG_NAM"], await StoredProvinceRows(app, tour.Id));
        await app.Inspect(async db => Assert.Equal(3, await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM tour_provinces").SingleAsync()));

        // Read back through API, publish without admin, then filter by every province code.
        Assert.Equal(["DA_NANG", "LAM_DONG", "QUANG_NAM"], (await agency.GetFromJsonAsync<TourDto>($"{Root}/{tour.Id}"))!.Configuration.ProvinceCodes!.Order(StringComparer.Ordinal).ToArray());
        tour = await Command(agency, tour, "publish");
        Assert.Equal("public", tour.Visibility);
        foreach (var code in new[] { "DA_NANG", "LAM_DONG", "QUANG_NAM" })
        {
            var page = await anonymous.GetFromJsonAsync<TourPage<TourListItem>>($"/api/v1/tours?provinceCode={code}");
            Assert.Equal(tour.Id, Assert.Single(page!.Items).Id);
        }
        Assert.Empty((await anonymous.GetFromJsonAsync<TourPage<TourListItem>>("/api/v1/tours?provinceCode=KHANH_HOA"))!.Items);
        Assert.Equal(3, (await anonymous.GetFromJsonAsync<PublicTourDto>($"/api/v1/tours/{tour.Id}"))!.Configuration.ProvinceCodes!.Length);

        // Saving an open tour preserves public visibility and still requires a province.
        Assert.Equal(HttpStatusCode.UnprocessableEntity,(await agency.PutAsJsonAsync($"{Root}/{tour.Id}",
            new UpdateTourRequest(tour.Revision,tour.Configuration with {ProvinceCodes=[]},"Invalid public edit"))).StatusCode);
        Assert.Equal(3,(await StoredProvinceRows(app,tour.Id)).Length);
        // A hidden tour can be incomplete while editing; publishing validates it again.
        tour=await Command(agency,tour,"hide",reason:"Edit coverage");
        var cleared = await Read<TourDto>(await agency.PutAsJsonAsync($"{Root}/{tour.Id}",
            new UpdateTourRequest(tour.Revision, tour.Configuration with { ProvinceCodes = [] }, "Clear")));
        Assert.Empty(await StoredProvinceRows(app, tour.Id));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await agency.PostAsJsonAsync($"{Root}/{tour.Id}/publish", new TourCommand(cleared.Revision))).StatusCode);
    }

    [Fact]
    public async Task Province_codes_are_written_replaced_and_read_from_tour_provinces_table_on_SQLite()
    {
        await using var app = new App();
        await ProvincePersistenceScenario(app);
        // SQLite provider: EnsureCreated schema from the EF model, not the SQL Server migration.
        await app.Inspect(async db => {
            Assert.Equal("Microsoft.EntityFrameworkCore.Sqlite", db.Database.ProviderName);
            Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM sqlite_master WHERE type='table' AND name='tour_provinces'").SingleAsync());
            Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM pragma_foreign_key_list('tour_provinces') WHERE \"table\"='tours' AND \"from\"='tour_id'").SingleAsync());
            Assert.True(await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM pragma_index_list('tour_provinces') WHERE \"unique\"=1").SingleAsync() >= 1);
        });
    }

    private sealed class SqlServerFactAttribute : FactAttribute
    {
        public const string Variable = "TRIPOPS_TEST_SQLSERVER";
        public SqlServerFactAttribute() { if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable(Variable))) Skip = $"Set {Variable} to a SQL Server instance (e.g. Server=(localdb)\\MSSQLLocalDB;Integrated Security=true;TrustServerCertificate=true) to run."; }
    }

    // Opt-in: creates a throw-away database "TripOps_Test_<guid>" on the given instance, applies the real EF migrations, then drops it.
    [SqlServerFact]
    public async Task Province_codes_are_persisted_in_real_SQL_Server_schema_created_by_migrations()
    {
        var builder = new Microsoft.Data.SqlClient.SqlConnectionStringBuilder(Environment.GetEnvironmentVariable(SqlServerFactAttribute.Variable)!)
            { InitialCatalog = $"TripOps_Test_{Guid.NewGuid():N}" };
        var connectionString = builder.ConnectionString;
        try
        {
            await using var app = new App(sqlServer: connectionString);
            await ProvincePersistenceScenario(app);
            await SupplierArchiveScenario(app);
            using (var customer = await app.Login("customer"))
            using (var agency = await app.Login("agency"))
            {
                var design = await Read<DesignRequestDto>(await customer.PostAsJsonAsync(
                    "/api/v1/tour-design-requests", new CreateDesignRequestInput(
                        "agency", "SQL customer", "sql-customer@example.test", "0900000000", "Da Lat",
                        DateTime.UtcNow.Date.AddDays(10), DateTime.UtcNow.Date.AddDays(11), 4,
                        BusinessName: "SQL business")), HttpStatusCode.Created);
                Assert.Equal(design.Id, Assert.Single(await Read<DesignRequestDto[]>(
                    await agency.GetAsync("/api/v1/agency/tour-design-requests"))).Id);
                Assert.Equal(design.Id, Assert.Single(await Read<DesignRequestDto[]>(
                    await customer.GetAsync("/api/v1/tour-design-requests"))).Id);
            }
            await app.Inspect(async db => {
                Assert.Equal("Microsoft.EntityFrameworkCore.SqlServer", db.Database.ProviderName);
                Assert.Contains("20261101130000_AddTourProvinces", await db.Database.GetAppliedMigrationsAsync());
                Assert.Contains("20261102085451_RemoveBookingSnapshotsAndProposalEvents", await db.Database.GetAppliedMigrationsAsync());
                Assert.Contains("20261104083345_AddBookingQuotationsAndMultiplePlans", await db.Database.GetAppliedMigrationsAsync());
                Assert.Equal(2, await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM sys.tables WHERE name IN ('booking_quotations', 'booking_supplier_requests')").SingleAsync());
                Assert.Equal(0, await db.Database.SqlQuery<int>($"SELECT CAST(is_unique AS int) AS Value FROM sys.indexes WHERE name='IX_tours_design_request_id' AND object_id=OBJECT_ID('tours')").SingleAsync());
                Assert.Equal(0, await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM sys.tables WHERE name IN ('booking_snapshots', 'booking_proposal_events')").SingleAsync());
                Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='tour_provinces' AND COLUMN_NAME='province_code' AND DATA_TYPE='nvarchar' AND CHARACTER_MAXIMUM_LENGTH=32 AND IS_NULLABLE='NO'").SingleAsync());
                Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM sys.foreign_keys WHERE name='FK_tour_provinces_tours_tour_id' AND parent_object_id=OBJECT_ID('tour_provinces') AND referenced_object_id=OBJECT_ID('tours')").SingleAsync());
                Assert.Equal(1, await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM sys.indexes WHERE name='IX_tour_provinces_tour_id_province_code' AND is_unique=1 AND object_id=OBJECT_ID('tour_provinces')").SingleAsync());
                // The unique index rejects a duplicate (tour_id, province_code) pair even when written directly.
                var tourId = await db.Tours.Select(t => t.Id).FirstAsync();
                db.TourProvinces.Add(new TourProvince { TourId = tourId, ProvinceCode = "LAM_DONG" });
                db.TourProvinces.Add(new TourProvince { TourId = tourId, ProvinceCode = "LAM_DONG" });
                await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
            });
        }
        finally
        {
            await using var cleanup = new TripOpsDbContext(new DbContextOptionsBuilder<TripOpsDbContext>().UseSqlServer(connectionString).Options);
            await cleanup.Database.EnsureDeletedAsync();
        }
    }

    [Fact]
    public async Task Province_persistence_scenario_is_not_a_source_text_check()
    {
        await using var app = new App(); await app.Initialize(); using var agency = await app.Login("agency");
        var tour = await Create(agency, Complete() with { ProvinceCodes = ["LAM_DONG"] });
        // Only the relational table is changed: the API must read the new set from tour_provinces rows.
        await app.Inspect(async db => {
            db.TourProvinces.Add(new TourProvince { TourId = tour.Id, ProvinceCode = "DA_NANG" });
            await db.SaveChangesAsync();
        });
        var reloaded = await agency.GetFromJsonAsync<TourDto>($"{Root}/{tour.Id}");
        Assert.Contains("DA_NANG", reloaded!.Configuration.ProvinceCodes!);
        Assert.Contains("LAM_DONG", reloaded.Configuration.ProvinceCodes!);

    }
}
