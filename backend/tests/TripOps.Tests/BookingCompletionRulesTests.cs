using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Bookings;

namespace TripOps.Tests;

public sealed class BookingCompletionRulesTests
{
    private static Booking Fixture()
    {
        return new Booking
        {
            Status = BookingStatus.InProgress, StartDate = new DateTime(2026, 11, 28),
            Tour = new Tour { AgencyId = "host" },
            BookingAgencies = [new BookingAgency { AgencyId = "host" }, new BookingAgency { AgencyId = "partner" }],
            AssignedGuides = [new BookingAssignedGuide { GuideId = "a", AgencyId = "host" },
                new BookingAssignedGuide { GuideId = "b", AgencyId = "host" },
                new BookingAssignedGuide { GuideId = "c", AgencyId = "partner" }],
            Timelines = [new BookingTimeline { DayNumber = 1, Attractions = [
                new BookingTimelineAttraction { AgencyId = "host", Checkins = [
                    new BookingAttractionCheckin { AgencyId = "host", GuideId = "a", AttendanceStatus = AttractionCheckinStatus.CheckedOut },
                    new BookingAttractionCheckin { AgencyId = "host", GuideId = "b", AttendanceStatus = AttractionCheckinStatus.CheckedIn }] }] },
                new BookingTimeline { DayNumber = 2, Attractions = [
                new BookingTimelineAttraction { AgencyId = "partner", Checkins = [
                    new BookingAttractionCheckin { AgencyId = "partner", GuideId = "c", AttendanceStatus = AttractionCheckinStatus.Skipped }] }] }]
        };
    }

    private static readonly DateTime LastDay = new(2026, 11, 28, 17, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void Completion_waits_for_every_guide_across_all_agencies_and_Vietnam_date()
    {
        var booking = Fixture();
        Assert.False(BookingCompletionRules.CanAutoComplete(booking, LastDay));
        booking.Timelines.First().Attractions.Single().Checkins.Last().AttendanceStatus = AttractionCheckinStatus.CheckedOut;
        Assert.False(BookingCompletionRules.CanAutoComplete(booking, LastDay.AddSeconds(-1)));
        Assert.True(BookingCompletionRules.CanAutoComplete(booking, LastDay));
        booking.Status = BookingStatus.Completed;
        Assert.False(BookingCompletionRules.CanAutoComplete(booking, LastDay));
    }

    [Fact]
    public void Missing_routes_invalid_routes_empty_trips_and_all_skipped_never_complete()
    {
        var booking = Fixture();
        var stops = booking.Timelines.SelectMany(d => d.Attractions).ToArray();
        foreach (var row in stops.SelectMany(s => s.Checkins)) row.AttendanceStatus = AttractionCheckinStatus.Skipped;
        Assert.False(BookingCompletionRules.CanAutoComplete(booking, LastDay));
        stops[0].Checkins.First().AttendanceStatus = AttractionCheckinStatus.CheckedOut;
        Assert.True(BookingCompletionRules.CanAutoComplete(booking, LastDay));
        stops[1].Checkins.Single().AgencyId = "host";
        Assert.False(BookingCompletionRules.CanAutoComplete(booking, LastDay));
        stops[1].Checkins.Clear();
        Assert.False(BookingCompletionRules.CanAutoComplete(booking, LastDay));
        booking.Timelines.Clear();
        Assert.False(BookingCompletionRules.CanAutoComplete(booking, LastDay));
    }
}
