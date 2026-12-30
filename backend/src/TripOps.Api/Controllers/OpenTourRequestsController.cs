using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using TripOps.Api.Infrastructure;
using TripOps.Service.Accounts;
using TripOps.Service.Tours;

namespace TripOps.Api.Controllers;

/// <summary>Khách lên phương án với AI rồi gửi thành yêu cầu mở cho mọi Agency; khách chọn một Agency đã báo giá.</summary>
[ApiController, Route("api/v1/tour-design-requests/open"), Authorize(Roles = "user")]
[Tags("Custom Tour Requests")]
public sealed class CustomerOpenRequestsController(OpenTourRequestService open) : ControllerBase
{
    private string Actor => User.FindFirstValue(ClaimTypes.NameIdentifier)!;

    [HttpPost("ai-plan")]
    [EnableRateLimiting("ai-chat")]
    [EndpointSummary("Let AI draft attractions and a day plan within the customer's budget; the system prices it as a full package (not saved)")]
    [ProducesResponseType<CustomerPlanDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Plan(CustomerPlanRequest request, CancellationToken ct) => Ok(await open.Plan(Actor, request, ct));

    [HttpPost("ai-plan/price")]
    [EndpointSummary("Re-price an edited plan (attractions changed, hotel class changed)")]
    [ProducesResponseType<CustomerPlanDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Price(CustomerPlanPriceRequest request, CancellationToken ct) => Ok(await open.Price(Actor, request, ct));

    [HttpPost("ai-plan/attraction")]
    [EnableRateLimiting("ai-chat")]
    [EndpointSummary("Estimate the ticket of an attraction the customer wants instead")]
    [ProducesResponseType<CustomerAttractionResult>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Attraction(AiAttractionOptionRequest request, CancellationToken ct) => Ok(await open.Attraction(Actor, request, ct));

    [HttpPost("ai-plan/attraction/alternative")]
    [EnableRateLimiting("ai-chat")]
    [EndpointSummary("Let AI pick another real attraction at the destination when the customer asks to swap one for \"somewhere else\"")]
    [ProducesResponseType<CustomerAttractionResult>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Alternative(AiAlternativeAttractionRequest request, CancellationToken ct) => Ok(await open.Alternative(Actor, request, ct));

    [HttpPost]
    [EndpointSummary("Send the AI plan as an open request that every approved Agency can quote for 3 days")]
    [ProducesResponseType<DesignRequestDto>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Create(CreateOpenRequestInput input, CancellationToken ct) =>
        StatusCode(StatusCodes.Status201Created, await open.Create(Actor, input, ct));

    [HttpGet("{id:int}/offers")]
    [EndpointSummary("List Agencies talking about or quoting the customer's open request")]
    [ProducesResponseType<OpenRequestOffersDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Offers(int id, CancellationToken ct) => Ok(await open.Offers(Actor, id, ct));

    [HttpPost("{id:int}/choose")]
    [EndpointSummary("Choose one quoted Agency; the other Agencies are declined automatically")]
    [ProducesResponseType<DesignRequestDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Choose(int id, ChooseOfferInput input, CancellationToken ct) => Ok(await open.Choose(Actor, id, input, ct));
}

[ApiController, Route("api/v1/agency/open-requests"), Authorize(Roles = "agency")]
[Tags("Custom Tour Requests")]
public sealed class AgencyOpenRequestsController(OpenTourRequestService open, CloudinaryStorage storage) : ControllerBase
{
    private string Actor => User.FindFirstValue(ClaimTypes.NameIdentifier)!;

    [HttpGet]
    [EndpointSummary("List open requests (all Agencies see them) and the ones this Agency joined")]
    [ProducesResponseType<IReadOnlyList<OpenRequestDto>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken ct) => Ok(await open.AgencyList(Actor, ct));

    [HttpGet("{id:int}")]
    [EndpointSummary("View an open request with the customer's AI plan (contact hidden until chosen)")]
    [ProducesResponseType<OpenRequestDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Detail(int id, CancellationToken ct) => Ok(await open.AgencyDetail(Actor, id, ct));

    [HttpPost("{id:int}/accept")]
    [EndpointSummary("Accept an open request: the Agency gets its own copy of the customer's AI itinerary to adjust")]
    [ProducesResponseType<OpenRequestDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Accept(int id, CancellationToken ct) => Ok(await open.Accept(Actor, id, ct));

    [HttpPost("{id:int}/skip")]
    [EndpointSummary("Skip an open request so it no longer shows for this Agency")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Skip(int id, CancellationToken ct) { await open.Skip(Actor, id, ct); return NoContent(); }

    [HttpGet("{id:int}/plan")]
    [EndpointSummary("The Agency's own itinerary for the request (the customer's AI itinerary before accepting)")]
    [ProducesResponseType<TourConfiguration>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Plan(int id, CancellationToken ct, [FromQuery] int? version = null) => Ok(await open.AgencyPlan(Actor, id, ct, version));

    [HttpPut("{id:int}/plan")]
    [EndpointSummary("Save the Agency's itinerary: times, attractions, hotels, restaurants and price per guest")]
    [ProducesResponseType<OpenRequestDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> SavePlan(int id, OpenPlanInput input, CancellationToken ct) => Ok(await open.SavePlan(Actor, id, input, ct));

    [HttpPut("{id:int}/plan-with-images"), RequestSizeLimit(TourSaveForm.MaxBytes), RequestFormLimits(MultipartBodyLengthLimit = TourSaveForm.MaxBytes)]
    [EndpointSummary("Save the Agency's itinerary with uploaded local images")]
    [ProducesResponseType<OpenRequestDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> SavePlanWithImages(int id, [FromForm] TourSaveForm form, CancellationToken ct)
    {
        await open.EnsureCanEditPlan(Actor, id, ct);
        var input = form.Read<OpenPlanInput>();
        var configuration = await form.Upload(input.Configuration, storage, Actor, ct);
        return Ok(await open.SavePlan(Actor, id, input with { Configuration = configuration }, ct));
    }

    [HttpPost("{id:int}/send")]
    [EndpointSummary("Send the Agency's itinerary and price per guest to the customer")]
    [ProducesResponseType<OpenRequestDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Send(int id, CancellationToken ct, [FromQuery] int? version = null) => Ok(await open.Send(Actor, id, ct, version));

    [HttpGet("invitations")]
    [EndpointSummary("List open-request co-hosting invitations received by this Agency as a partner")]
    [ProducesResponseType<IReadOnlyList<OpenPartnerInvitationDto>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Invitations(CancellationToken ct) => Ok(await open.PartnerInvitations(Actor, ct));

    [HttpGet("{id:int}/co-hosts")]
    [EndpointSummary("List the lead Agency and invited co-host partners for an open-request offer version")]
    public async Task<ActionResult<DesignCoHostDto[]>> CoHosts(int id, CancellationToken ct, [FromQuery] int? offerId = null, [FromQuery] int? version = null) =>
        Ok(await open.GetOfferCoHosts(Actor, id, offerId, version, ct));

    [HttpPost("{id:int}/co-hosts")]
    [EndpointSummary("Lead Agency invites an approved partner onto a version of its open-request offer")]
    public async Task<ActionResult<DesignCoHostDto[]>> InviteCoHost(int id, InviteDesignCoHost input, CancellationToken ct) =>
        Ok(await open.InviteOfferCoHost(Actor, id, input, ct));

    [HttpPost("{id:int}/co-hosts/decision")]
    [EndpointSummary("Invited partner accepts or rejects an open-request co-hosting invitation")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> DecideCoHost(int id, DesignCoHostDecision input, CancellationToken ct, [FromQuery] int? offerId = null)
    {
        await open.DecideOfferCoHost(Actor, id, offerId, input, ct);
        return NoContent();
    }

    [HttpDelete("{id:int}/co-hosts/{partner}")]
    [EndpointSummary("Lead Agency removes a co-host partner from a version of its open-request offer")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> RemoveCoHost(int id, string partner, CancellationToken ct, [FromQuery] int? version = null, [FromQuery] string? reason = null)
    {
        await open.RemoveOfferCoHost(Actor, id, partner, version, reason, ct);
        return NoContent();
    }

    [HttpGet("{id:int}/working-offer")]
    [EndpointSummary("Lead or accepted co-host reads the working tour configuration for an open-request offer version")]
    public async Task<ActionResult<TourDto>> WorkingOffer(int id, CancellationToken ct, [FromQuery] int? offerId = null, [FromQuery] int? version = null) =>
        Ok(await open.WorkingOffer(Actor, id, offerId, version, ct));

    [HttpPut("{id:int}/segment")]
    [EndpointSummary("Accepted co-host saves its own segment content and age-price table on an open-request offer")]
    public async Task<ActionResult<TourDto>> SaveSegment(int id, DesignSegmentInput input, CancellationToken ct, [FromQuery] int? offerId = null) =>
        Ok(await open.SaveOfferSegment(Actor, id, offerId, input, ct));

    [HttpPut("{id:int}/segment/with-images"), RequestSizeLimit(TourSaveForm.MaxBytes), RequestFormLimits(MultipartBodyLengthLimit = TourSaveForm.MaxBytes)]
    [EndpointSummary("Accepted co-host saves its own segment content with uploaded images on an open-request offer")]
    public async Task<ActionResult<TourDto>> SaveSegmentWithImages(int id, [FromForm] TourSaveForm form, CancellationToken ct, [FromQuery] int? offerId = null)
    {
        var input = form.Read<DesignSegmentInput>();
        var uploaded = await form.UploadImages(input.OwnedImages?.Select(x => x.Url), storage, Actor, ct);
        var updated = input with { OwnedImages = input.OwnedImages?.Select(x => x with { Url = uploaded.GetValueOrDefault(x.Url, x.Url) }).ToArray() };
        return Ok(await open.SaveOfferSegment(Actor, id, offerId, updated, ct));
    }
}
