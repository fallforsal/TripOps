using TripOps.Data.Entities;
using TripOps.Data.Enums;
using TripOps.Service.Payments;

namespace TripOps.Service.Bookings;

public static class BookingCompletionRules
{
    public static bool IsGuideAssignmentCompleted(BookingAttractionCheckin assignment) =>
        assignment.AttendanceStatus is AttractionCheckinStatus.CheckedOut or AttractionCheckinStatus.Skipped;

    private static bool HasValidAssignments(Booking booking, BookingTimelineAttraction stop)
    {
        var agencyId = stop.AgencyId ?? booking.Tour?.AgencyId;
        return agencyId is not null && BookingAlliance.IsMember(booking, agencyId) &&
            stop.Checkins.Count > 0 &&
            stop.Checkins.Select(c => c.GuideId).Distinct().Count() == stop.Checkins.Count &&
            stop.Checkins.All(c => c.AgencyId == agencyId &&
                booking.AssignedGuides.Any(g => g.GuideId == c.GuideId && g.AgencyId == agencyId));
    }

    public static bool HasCompleteGuideCoverage(Booking booking)
    {
        var stops = GuideLocationCheckinRules.OrderedStops(booking.Timelines);
        return stops.Count > 0 && stops.All(stop => HasValidAssignments(booking, stop));
    }

    // The itinerary must provide an operational end point on its last day.
    // Trips with only meals/accommodation on that day need a closing stop.
    public static bool HasClosingStop(Booking booking)
    {
        if (booking.Timelines.Count == 0) return false;
        var lastDay = booking.Timelines.Max(d => d.DayNumber);
        return lastDay >= 1 && booking.Timelines.Any(d =>
            d.DayNumber == lastDay && d.Attractions.Count > 0);
    }

    public static bool CanAutoComplete(Booking booking, DateTime utcNow)
    {
        if (booking.Status != BookingStatus.InProgress ||
            !HasClosingStop(booking) || !HasCompleteGuideCoverage(booking))
            return false;

        var lastDay = booking.Timelines.Max(d => d.DayNumber);
        if (booking.StartDate.Date.AddDays(lastDay - 1) > PaymentRules.VietnamDate(utcNow))
            return false;

        var assignments = GuideLocationCheckinRules.OrderedStops(booking.Timelines)
            .SelectMany(s => s.Checkins).ToArray();
        // Skips advance the itinerary, but an entirely skipped trip is not proof
        // that a tour was performed and must not start settlement automatically.
        return assignments.Any(c => c.AttendanceStatus == AttractionCheckinStatus.CheckedOut) &&
            assignments.All(IsGuideAssignmentCompleted);
    }
}
