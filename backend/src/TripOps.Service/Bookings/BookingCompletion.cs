using TripOps.Data.Entities;
using TripOps.Data.Enums;

namespace TripOps.Service.Bookings;

public sealed partial class BookingService
{
    // Caller owns the booking-level lock and transaction, and saves the tracked
    // checkout, booking, settlement rows and workflow notifications together.
    // Never expose this method as a client-command endpoint.
    public async Task<bool> TryAutoCompleteAsync(Booking booking, DateTime utcNow, CancellationToken ct)
    {
        if (!BookingCompletionRules.CanAutoComplete(booking, utcNow))
            return false;

        booking.Status = BookingStatus.Completed;
        booking.UpdatedAt = UtcNow;
        await CancellationSettlements.MarkTourCompleted(booking, ct);
        foreach (var guide in booking.AssignedGuides.Select(g => g.GuideId).Distinct())
            Repo.Notify(guide, $"Hành trình booking {booking.BookingCode} đã hoàn thành.", booking.Id, null);
        return true;
    }
}
