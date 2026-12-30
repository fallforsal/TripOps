using TripOps.Service.Ai;

namespace TripOps.Tests;

// Câu hỏi tiếp theo AI trả lời từ danh sách vừa gợi ý: thẻ tour vẫn hiện dù AI viết gọn tên (bỏ "2 ngày 1 đêm").
public sealed partial class BookingFlowTests
{
    [Fact]
    public void Mentioned_tours_match_short_names_without_duration_suffix()
    {
        var tours = new[]
        {
            RankTour(1, "Khám Phá Đà Lạt - Xứ sờ Ngàn Hoa", "Đà Lạt", 70000),
            RankTour(2, "Đà Lạt hồ Xuân Hương & Trại Mát 2 ngày 1 đêm", "Đà Lạt", 10000),
            RankTour(3, "Đà Lạt hồ Tuyền Lâm & rừng thông 4 ngày 3 đêm", "Đà Lạt", 74000),
            RankTour(4, "Đà Lạt Cầu Đất & nông trại 3 ngày 2 đêm", "Đà Lạt", 50000),
            RankTour(5, "Đà Lạt hoa & hồ Xuân Hương 2 ngày 1 đêm", "Đà Lạt", 30000),
        };
        const string reply = """
            Trong danh sách vừa gợi ý, có 3 tour Đà Lạt 2 ngày 1 đêm:
            - Khám Phá Đà Lạt - Xứ sờ Ngàn Hoa – từ 70.000đ/khách
            - Đà Lạt hồ Xuân Hương & Trại Mát – từ 10.000đ/khách
            - Đà Lạt hoa & hồ Xuân Hương – từ 30.000đ/khách
            """;

        var ids = GuestAssistantService.MentionedTours(reply, tours).Select(t => t.Id).ToArray();

        Assert.Equal(new[] { 1, 2, 5 }, ids);
    }

    [Fact]
    public void Mentioned_tours_ignore_names_that_are_too_short_after_trimming()
    {
        var tours = new[] { RankTour(1, "Đà Lạt 2 ngày 1 đêm", "Đà Lạt", 10000) };

        Assert.Empty(GuestAssistantService.MentionedTours("Đà Lạt mùa này rất đẹp.", tours));
        Assert.Single(GuestAssistantService.MentionedTours("Tour Đà Lạt 2 ngày 1 đêm còn chỗ.", tours));
    }
}
