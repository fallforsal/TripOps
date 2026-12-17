using TripOps.Service.Settlements;

namespace TripOps.Tests;

public sealed class AdvanceAutoRetryTests
{
    private static AdvanceDto Attempt(int id, int stage, string status, int minute) =>
        new(id, stage, 35_200m, status, "PAYOS", $"ADV{id}", null, null, null, new DateTime(2026, 12, 17, 15, minute, 0, DateTimeKind.Utc));

    private static AdvancePlanDto Plan(decimal targetPercent, params AdvanceDto[] advances) =>
        new(1, 1, "BK1", "Tour", DateTime.UtcNow.AddDays(20), "agency", "Agency", true, "Deposited",
            100_000m, 10m, 88_000m, 100_000m, 40m, targetPercent, 35_200m, 0m, 35_200m, null,
            [], [], advances, "VCB", "0123", "A", 0m);

    [Fact]
    public void Automatic_run_does_not_retry_a_stage_whose_last_attempt_failed()
    {
        Assert.False(AgencySettlementService.LastAttemptFailed(Plan(40m)));                                      // chưa thử lần nào
        Assert.True(AgencySettlementService.LastAttemptFailed(Plan(40m, Attempt(1, 2, "Failed", 1))));
        Assert.True(AgencySettlementService.LastAttemptFailed(Plan(40m, Attempt(1, 2, "Failed", 1), Attempt(2, 2, "Failed", 5))));
        // Admin chuyển lại được (lần sau cùng không lỗi) → không chặn.
        Assert.False(AgencySettlementService.LastAttemptFailed(Plan(40m, Attempt(1, 2, "Failed", 1), Attempt(2, 2, "Paid", 5))));
        // Đợt 20% lỗi không chặn đợt lên 40%.
        Assert.False(AgencySettlementService.LastAttemptFailed(Plan(40m, Attempt(1, 1, "Failed", 1))));
        Assert.True(AgencySettlementService.LastAttemptFailed(Plan(20m, Attempt(1, 1, "Failed", 1))));
    }
}
