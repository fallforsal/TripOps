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
    [Fact]
    public async Task TourCompletion_Start_requires_guide_coverage_and_final_day_stop()
    {
        using var app = new App(); await app.Initialize();
        int bookingId;
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TripOpsDbContext>();
            var booking = new Booking
            {
                BookingCode = "COMPLETE-NO-ROUTE-" + Guid.NewGuid().ToString("N"),
                TourId = 1, CustomerId = "customer1",
                StartDate = PaymentRules.VietnamDate(DateTime.UtcNow),
                ContactName = "Test", ContactPhone = "0900000000",
                ContactEmail = "customer1@example.test",
                Status = BookingStatus.Confirmed, TotalAmount = 1000000m,
                BookingAgencies = [new BookingAgency { AgencyId = "agency1", IsHost = true }],
                AssignedGuides = [new BookingAssignedGuide { GuideId = "guide1", AgencyId = "agency1" }],
                Timelines = [new BookingTimeline { DayNumber = 1, Title = "Visit",
                    Attractions = [new BookingTimelineAttraction { AgencyId = "agency1", OriginalLocationName = "Visit",
                        Checkins = [new BookingAttractionCheckin { GuideId = "guide1", AgencyId = "agency1" }] }] },
                    new BookingTimeline { DayNumber = 2, Title = "Return" }]
            };
            db.Bookings.Add(booking);
            await db.SaveChangesAsync();
            bookingId = booking.Id;
        }
        using var guide = await app.Client("guide1@example.test");
        Assert.Equal(HttpStatusCode.Conflict,
            (await guide.PostAsync($"/api/v1/guide/bookings/{bookingId}/start", null)).StatusCode);
    }

    [Fact]
    public async Task TourCompletion_Final_skip_completes_only_after_an_actual_checkout()
    {
        using var app = new App(builder => builder.ConfigureAppConfiguration((_, config) =>
            config.AddInMemoryCollection(new Dictionary<string, string?> { ["Storage:UseLocal"] = "true" })));
        await app.Initialize();
        var bookingId = await MakeCheckinPhotoBooking(app);
        using var guide = await app.Client("guide1@example.test");
        var stops = (await guide.GetFromJsonAsync<BookingDto>($"/api/v1/guide/bookings/{bookingId}"))!
            .SnapshotDays!.SelectMany(d => d.Locations).ToArray();
        var first = $"/api/v1/guide/bookings/{bookingId}/locations/{stops[0].Id}";
        using (var form = PhotoForm(1))
            (await guide.PostAsync(first + "/check-in-with-images", form)).EnsureSuccessStatusCode();
        using (var form = PhotoForm(1))
            (await guide.PostAsync(first + "/check-out-with-images", form)).EnsureSuccessStatusCode();
        using var skip = PhotoForm(1, status: "Skipped", note: "Weather");
        var result = await Read<BookingDto>(await guide.PostAsync(
            $"/api/v1/guide/bookings/{bookingId}/locations/{stops[1].Id}/check-in-with-images", skip));
        Assert.Equal("Completed", result.Status);
    }
}
