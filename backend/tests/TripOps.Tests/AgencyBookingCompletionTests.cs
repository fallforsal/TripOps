using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using TripOps.Data;
using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Bookings;
using TripOps.Service.Payments;

namespace TripOps.Tests;

public sealed partial class BookingFlowTests
{
    // Create an operational itinerary for the otherwise empty three-day seed tour.
    private static async Task SeedCompletionItinerary(App app)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<TripOpsDbContext>();
        db.TourTimelines.AddRange(
            new TourTimeline { TourId = 1, DayNumber = 1, Title = "Departure",
                Attractions = [new TouristAttraction { Name = "Visit", AgencyId = "agency1" }] },
            new TourTimeline { TourId = 1, DayNumber = 3, Title = "Return",
                Attractions = [new TouristAttraction { Name = "Drop-off", AgencyId = "agency1" }] });
        await db.SaveChangesAsync();
    }

    private static async Task<BookingDto> StartedBookingForCompletion(App app)
    {
        await SeedCompletionItinerary(app);
        using var customer = await app.Client("customer1@example.test");
        using var agency = await app.Client("agency1@example.test");
        using var guide = await app.Client("guide1@example.test");
        var booking = await Read<BookingDto>(await customer.PostAsJsonAsync("/api/v1/bookings",
            TenMillion() with { StartDate = DateTime.UtcNow.Date }));
        (await agency.PostAsJsonAsync($"/api/v1/agency/bookings/{booking.Id}/decision", new BookingDecisionRequest("approve", null))).EnsureSuccessStatusCode();
        var locations = booking.SnapshotDays!.SelectMany(d => d.Locations)
            .Select(l => new { locationId = l.Id, guideIds = new[] { "guide1" } }).ToArray();
        (await agency.PutAsJsonAsync($"/api/v1/agency/bookings/{booking.Id}/guide-routing",
            new { locations })).EnsureSuccessStatusCode();
        return await Read<BookingDto>(await guide.PostAsync($"/api/v1/guide/bookings/{booking.Id}/start", null));
    }

    private static async Task MoveBookingToFinalDay(App app, int bookingId)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<TripOpsDbContext>();
        var booking = await db.Bookings.Include(b => b.Timelines).SingleAsync(b => b.Id == bookingId);
        booking.StartDate = PaymentRules.VietnamDate(DateTime.UtcNow)
            .AddDays(1 - booking.Timelines.Max(d => d.DayNumber));
        await db.SaveChangesAsync();
    }

    private static async Task<BookingDto> CompleteGuideRoute(HttpClient guide, int bookingId)
    {
        var detail = (await guide.GetFromJsonAsync<BookingDto>($"/api/v1/guide/bookings/{bookingId}"))!;
        foreach (var stop in detail.SnapshotDays!.OrderBy(d => d.DayNumber).SelectMany(d => d.Locations))
        {
            if (stop.AttendanceStatus is "CheckedOut" or "Skipped") continue;
            var path = $"/api/v1/guide/bookings/{bookingId}/locations/{stop.Id}";
            if (stop.AttendanceStatus != "CheckedIn")
            {
                using var form = PhotoForm(1);
                (await guide.PostAsync(path + "/check-in-with-images", form)).EnsureSuccessStatusCode();
            }
            using var checkout = PhotoForm(1);
            (await guide.PostAsync(path + "/check-out-with-images", checkout)).EnsureSuccessStatusCode();
        }
        return (await guide.GetFromJsonAsync<BookingDto>($"/api/v1/guide/bookings/{bookingId}"))!;
    }

    [Fact]
    public async Task TourCompletion_Manual_routes_are_removed_for_every_role()
    {
        using var app = new App(); await app.Initialize();
        var booking = await StartedBookingForCompletion(app);
        foreach (var email in new[] { "customer1@example.test", "guide1@example.test", "admin1@example.test", "agency1@example.test", "agency2@example.test" })
        {
            using var client = await app.Client(email);
            Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync($"/api/v1/agency/bookings/{booking.Id}/complete", null)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync($"/api/v1/guide/bookings/{booking.Id}/complete", null)).StatusCode);
        }
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<TripOpsDbContext>();
        Assert.Equal(BookingStatus.InProgress, (await db.Bookings.SingleAsync(b => b.Id == booking.Id)).Status);
        Assert.All(await db.BookingAgencies.Where(a => a.BookingId == booking.Id).ToListAsync(), a => Assert.Null(a.TourCompletedAt));
    }

    [Fact]
    public async Task TourCompletion_Final_checkout_is_atomic_and_retry_does_not_reset_settlement()
    {
        var clock = new TestClock { Fixed = Now() };
        using var app = SettlementApp(new FakePayout(), clock); await app.Initialize();
        var booking = await StartedBookingForCompletion(app);
        await MoveBookingToFinalDay(app, booking.Id);
        using var guide = await app.Client("guide1@example.test");
        var completedAt = clock.Fixed!.Value;
        var completed = await CompleteGuideRoute(guide, booking.Id);
        Assert.Equal("Completed", completed.Status);
        using var customer = await app.Client("customer1@example.test");
        Assert.Equal("Completed", (await customer.GetFromJsonAsync<BookingDto>($"/api/v1/bookings/{booking.Id}"))!.Status);
        int notifications;
        using (var scope = app.Services.CreateScope())
            notifications = await scope.ServiceProvider.GetRequiredService<TripOpsDbContext>().WorkflowNotifications.CountAsync(n => n.BookingId == booking.Id);
        clock.Fixed = completedAt.AddHours(8);
        var last = completed.SnapshotDays!.Last().Locations.Last();
        using var form = PhotoForm(1);
        Assert.Equal(HttpStatusCode.Conflict, (await guide.PostAsync(
            $"/api/v1/guide/bookings/{booking.Id}/locations/{last.Id}/check-out-with-images", form)).StatusCode);
        using var verify = app.Services.CreateScope();
        var db = verify.ServiceProvider.GetRequiredService<TripOpsDbContext>();
        var row = await db.BookingAgencies.SingleAsync(a => a.BookingId == booking.Id);
        Assert.Equal(SettlementStatus.Ready, row.SettlementStatus);
        Assert.Equal(completedAt, row.TourCompletedAt);
        Assert.Equal(completedAt.AddDays(2), row.AutoPayoutAt);
        Assert.Equal(notifications, await db.WorkflowNotifications.CountAsync(n => n.BookingId == booking.Id));
    }
}
