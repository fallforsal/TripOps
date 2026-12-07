using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using TripOps.Service.Tours;

namespace TripOps.Api.Controllers;

/// <summary>
/// Kiểm tra tour trước khi đăng và lập giá tạm tính theo số khách. Không lưu gì: Agency gửi tour đang soạn, nhận lại
/// danh sách vấn đề, bảng chi phí, các khoản còn thiếu và (nếu có AI) lời giải thích. Mọi con số do hệ thống tính.
/// </summary>
[ApiController, Authorize(Roles = "agency"), Route("api/v1/agency/ai/tour-review"), Tags("AI Assistant")]
public sealed class TourReviewController(TourReviewService review) : ControllerBase
{
    [HttpPost]
    [EnableRateLimiting("ai-chat")]
    [EndpointSummary("Check a tour before publishing and estimate its cost and price per guest for several group sizes")]
    [ProducesResponseType<TourReviewResult>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status429TooManyRequests)]
    public async Task<IActionResult> Review(TourReviewRequest request, CancellationToken ct) =>
        Ok(await review.Review(User.FindFirstValue(ClaimTypes.NameIdentifier)!, request, ct));
}
