using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using TripOps.Service.Accounts;
using TripOps.Api.Infrastructure;
using TripOps.Service.Tours;

namespace TripOps.Api.Controllers;

[ApiController, Authorize(Roles = "agency"), Route("api/v1/agency/tours")]
[Tags("Tour Management")]
public sealed class AgencyToursController(TourService tours, CloudinaryStorage storage) : ControllerBase
{
    private string Actor => User.FindFirstValue(ClaimTypes.NameIdentifier)!;

    [HttpPost("with-images"), RequestSizeLimit(TourSaveForm.MaxBytes), RequestFormLimits(MultipartBodyLengthLimit=TourSaveForm.MaxBytes)]
    [EndpointSummary("Save a new tour and upload selected local images together")]
    [ProducesResponseType<TourDto>(201)]
    public async Task<IActionResult> CreateWithImages([FromForm] TourSaveForm form,CancellationToken ct)
    {
        await tours.Agency(Actor,ct);
        var configuration=await form.Upload(form.Read<TourConfiguration>(),storage,Actor,ct);
        var tour=await tours.Create(Actor,configuration,ct);
        return CreatedAtAction(nameof(Get),new {id=tour.Id},tour);
    }
    [HttpPut("{id:int}/with-images"), RequestSizeLimit(TourSaveForm.MaxBytes), RequestFormLimits(MultipartBodyLengthLimit=TourSaveForm.MaxBytes)]
    [EndpointSummary("Save the selected tour configuration and its local images together")]
    [ProducesResponseType<TourDto>(200)]
    public async Task<IActionResult> UpdateWithImages(int id,[FromForm] TourSaveForm form,CancellationToken ct)
    {
        var input=form.Read<UpdateTourRequest>();
        var current=await tours.Get(Actor,id,false,ct);
        if(input.Revision!=current.Revision)throw new TourException(409,"Tour đã thay đổi. Vui lòng tải lại.");
        var configuration=await form.Upload(input.Configuration,storage,Actor,ct);
        return Ok(await tours.Update(Actor,id,input with {Configuration=configuration},ct));
    }

    [HttpPost]
    [EndpointSummary("Create a tour draft")]
    [ProducesResponseType<TourDto>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Create(TourConfiguration request, CancellationToken ct)
    {
        var tour = await tours.Create(Actor, request, ct);
        return CreatedAtAction(nameof(Get), new { id = tour.Id }, tour);
    }


    [HttpGet]
    [EndpointSummary("List the authenticated Agency's tours")]
    [ProducesResponseType<TourPage<TourListItem>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken ct, string? status = null,
        string? search = null, string? provinceCode = null, int page = 1, int pageSize = 20) =>
        Ok(await tours.List(Actor, false, status, search, null, null, null, page, pageSize, ct, provinceCode));
    [HttpGet("candidate-agencies")]
    [EndpointSummary("Find candidate co-hosting Agencies with published tours in the specified province(s)")]
    [ProducesResponseType<IReadOnlyList<CandidateAgencyDto>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> CandidateAgencies(CancellationToken ct, string? provinceCode = null, bool excludeSelf = true) =>
        Ok(await tours.FindCandidateAgencies(Actor, provinceCode, excludeSelf, ct));
    [HttpGet("{id:int}")]
    [EndpointSummary("Get an Agency-owned tour and its configuration")]
    [ProducesResponseType<TourDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(int id, CancellationToken ct) => Ok(await tours.Get(Actor, id, false, ct));
    [HttpPut("{id:int}")]
    [EndpointSummary("Save the current working itinerary, services, options and pricing")]
    [ProducesResponseType<TourDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Update(int id, UpdateTourRequest request, CancellationToken ct) => Ok(await tours.Update(Actor, id, request, ct));
    [HttpGet("{id:int}/validation")]
    [EndpointSummary("Check whether the draft is ready for direct publication")]
    [ProducesResponseType<TourValidationResult>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Validate(int id, CancellationToken ct) => Ok(await tours.ValidateDraft(Actor, id, ct));
    [HttpPost("{id:int}/complete")]
    [EndpointSummary("Complete a validated tour and keep it hidden")]
    [ProducesResponseType<TourDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Complete(int id, TourCommand request, CancellationToken ct) => Ok(await tours.Command(Actor, id, "complete", request, ct));

    [HttpPost("{id:int}/publish")]
    [Tags("Tour Publishing"), EndpointSummary("Publish a complete Agency tour directly")]
    [ProducesResponseType<TourDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Publish(int id, TourCommand request, CancellationToken ct) => Ok(await tours.Command(Actor, id, "publish", request, ct));
    [HttpPost("{id:int}/hide")]
    [Tags("Tour Publishing"), EndpointSummary("Hide a published tour with a reason")]
    [ProducesResponseType<TourDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Hide(int id, TourCommand request, CancellationToken ct) => Ok(await tours.Command(Actor, id, "hide", request, ct));
    [HttpDelete("{id:int}")]
    [EndpointSummary("Soft archive a hidden tour and preserve its history")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Delete(int id, [FromQuery] int revision, CancellationToken ct)
    { await tours.Command(Actor, id, "delete", new(revision), ct); return NoContent(); }
    [HttpPost("{id:int}/duplicate")]
    [EndpointSummary("Duplicate a tour into an independent draft")]
    [ProducesResponseType<TourDto>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Duplicate(int id, DuplicateTourRequest request, CancellationToken ct)
    {
        var tour = await tours.Duplicate(Actor, id, request, ct);
        return CreatedAtAction(nameof(Get), new { id = tour.Id }, tour);
    }
    [HttpGet("{id:int}/versions")]
    [EndpointSummary("List private design tour version metadata")]
    [ProducesResponseType<TourPage<TourVersionDto>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Versions(int id, CancellationToken ct, int page = 1, int pageSize = 20) => Ok(await tours.Versions(Actor, id, page, pageSize, ct));
    [HttpGet("{id:int}/versions/{number:int}")]
    [EndpointSummary("Get a private design tour snapshot")]
    [ProducesResponseType<TourVersionDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Version(int id, int number, CancellationToken ct) => Ok(await tours.Version(Actor, id, number, ct));

}

[ApiController, Authorize(Roles = "agency"), Route("api/v1/agency/suppliers")]
[Tags("Agency Supplier Directory")]
public sealed class AgencySuppliersController(TourService tours) : ControllerBase
{
    private string Actor => User.FindFirstValue(ClaimTypes.NameIdentifier)!;
    [HttpGet]
    [EndpointSummary("List private hotels and restaurants belonging to the authenticated Agency")]
    [ProducesResponseType<IReadOnlyList<SupplierDto>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken ct, string? type = null, string? search = null) =>
        Ok(await tours.Suppliers(Actor, type, search, ct));
    [HttpGet("{id:int}")]
    [EndpointSummary("Get an active supplier owned by the authenticated Agency")]
    [ProducesResponseType<SupplierDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Get(int id, CancellationToken ct) =>
        Ok(await tours.GetSupplier(Actor, id, ct));
    [HttpDelete("{id:int}")]
    [EndpointSummary("Archive an Agency supplier, removing it from the directory while preserving existing tours")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        await tours.DeleteSupplier(Actor, id, ct);
        return NoContent();
    }
    [HttpPost]
    [EndpointSummary("Save a hotel or restaurant in the Agency's private directory")]
    [ProducesResponseType<SupplierDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Create(SupplierRequest request, CancellationToken ct) =>
        Ok(await tours.CreateSupplier(Actor, request, ct));
    [HttpPut("{id:int}")]
    [EndpointSummary("Edit an Agency-owned supplier without changing tour snapshots")]
    [ProducesResponseType<SupplierDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Update(int id, SupplierRequest request, CancellationToken ct) =>
        Ok(await tours.UpdateSupplier(Actor, id, request, ct));
}

[ApiController, Authorize(Roles = "admin"), Route("api/v1/admin/tours")]
[Tags("Tour Moderation")]
public sealed class AdminToursController(TourService tours) : ControllerBase
{
    private string Actor => User.FindFirstValue(ClaimTypes.NameIdentifier)!;
    [HttpGet]
    [EndpointSummary("List tours for post-publication moderation")]
    [ProducesResponseType<TourPage<TourListItem>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken ct, string? status = "completed", string? search = null,
        string? provinceCode = null, int page = 1, int pageSize = 20) => Ok(await tours.List(Actor, true, status, search, null, null, null, page, pageSize, ct, provinceCode));
    [HttpGet("{id:int}")]
    [EndpointSummary("Inspect a tour for moderation")]
    [ProducesResponseType<TourDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(int id, CancellationToken ct) => Ok(await tours.Get(Actor, id, true, ct));
    [HttpPost("{id:int}/hide")]
    [EndpointSummary("Admin hides a published tour with a reason")]
    [ProducesResponseType<TourDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Hide(int id, TourCommand request, CancellationToken ct) => Ok(await tours.Command(Actor, id, "hide", request, ct, administrator: true));
}

[ApiController, Route("api/v1/tours")]
[Tags("Tour Publishing")]
public sealed class ToursController(TourService tours) : ControllerBase
{
    [HttpGet]
    [EndpointSummary("Browse published tours with filtering and pagination")]
    [ProducesResponseType<TourPage<TourListItem>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken ct, string? search = null, string? destination = null,
        string? provinceCode = null, decimal? maxPrice = null, int? headcount = null, int page = 1, int pageSize = 20) =>
        Ok(await tours.List(null, false, null, search, destination, maxPrice, headcount, page, pageSize, ct, provinceCode));
    [HttpGet("popular-destinations")]
    [EndpointSummary("Provinces ranked by number of tour bookings (for the home page)")]
    [ProducesResponseType<IReadOnlyList<PopularDestinationItem>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> PopularDestinations(CancellationToken ct, int limit = 12) =>
        Ok(await tours.PopularDestinations(limit, ct));
    [HttpGet("{id:int}")]
    [EndpointSummary("Get a public published tour")]
    [ProducesResponseType<PublicTourDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(int id, CancellationToken ct) => Ok(await tours.PublicGet(id, ct));
    [HttpGet("~/api/v1/files/tours/{id:int}/contract-sample")]
    [Produces("application/pdf")]
    [EndpointSummary("Sample contract PDF of a public tour, using the agency's saved contract template")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> ContractSample(int id, CancellationToken ct) =>
        File(await tours.PublicContractSample(id, ct), "application/pdf");
}

[ApiController, Authorize(Roles = "agency"), Route("api/v1/agency/ai/itinerary-drafts")]
[Tags("Tour Management")]
public sealed class ItineraryDraftsController(TourService tours) : ControllerBase
{
    [HttpPost]
    [EndpointSummary("Generate an AI-assisted draft (503 until the integration is configured)")]
    [ProducesResponseType<TourDto>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Create(AiDraftRequest request, CancellationToken ct)
    {
        var tour = await tours.AiCreate(User.FindFirstValue(ClaimTypes.NameIdentifier)!, request, ct);
        return Created($"/api/v1/agency/tours/{tour.Id}", tour);
    }

    [HttpPost("preview")]
    [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("ai-chat")]
    [EndpointSummary("Let AI draft a tour outline for review without saving it")]
    [ProducesResponseType<TourConfiguration>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Preview(AiDraftRequest request, CancellationToken ct) =>
        Ok(await tours.AiPreview(User.FindFirstValue(ClaimTypes.NameIdentifier)!, request, ct));

    [HttpPost("hotel-options")]
    [EnableRateLimiting("ai-chat")]
    [EndpointSummary("Suggest eligible hotels for the Agency's current AI draft")]
    [ProducesResponseType<IReadOnlyList<AiServiceCandidate>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> HotelOptions(TourConfiguration draft, CancellationToken ct) =>
        Ok(await tours.AiHotelOptions(User.FindFirstValue(ClaimTypes.NameIdentifier)!, draft, ct));

    [HttpPost("meal-options")]
    [EnableRateLimiting("ai-chat")]
    [EndpointSummary("Suggest eligible restaurants for a meal in the Agency's current AI draft")]
    [ProducesResponseType<IReadOnlyList<AiServiceCandidate>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> MealOptions(TourConfiguration draft, CancellationToken ct) =>
        Ok(await tours.AiMealOptions(User.FindFirstValue(ClaimTypes.NameIdentifier)!, draft, ct));

    [HttpPost("attraction-option")]
    [EnableRateLimiting("ai-chat")]
    [EndpointSummary("Estimate admission for a replacement attraction in an unsaved AI draft")]
    [ProducesResponseType<ActivityInput>(StatusCodes.Status200OK)]
    public async Task<IActionResult> AttractionOption(AiAttractionOptionRequest request, CancellationToken ct) =>
        Ok(await tours.AiAttractionOption(User.FindFirstValue(ClaimTypes.NameIdentifier)!, request, ct));

    [HttpPost("save")]
    [EndpointSummary("Save a reviewed AI outline as a hidden AI-generated draft")]
    [ProducesResponseType<TourDto>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Save(TourConfiguration configuration, CancellationToken ct)
    {
        var tour = await tours.AiSave(User.FindFirstValue(ClaimTypes.NameIdentifier)!, configuration, ct);
        return Created($"/api/v1/agency/tours/{tour.Id}", tour);
    }
}

[ApiController, Authorize(Roles = "agency"), Route("api/v1/services")]
[Tags("Service Management")]
public sealed class TourServicesController(TourService tours) : ControllerBase
{
    [HttpGet]
    [EndpointSummary("Browse approved Provider services eligible for tour configuration")]
    [ProducesResponseType<TourPage<TourServiceReference>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken ct, string? category = null, string? search = null,
        int page = 1, int pageSize = 20) => Ok(await tours.Catalogue(User.FindFirstValue(ClaimTypes.NameIdentifier)!, category, search, page, pageSize, ct));
    [HttpGet("{id:int}")]
    [EndpointSummary("Get an eligible service and its authoritative Provider reference")]
    [ProducesResponseType<TourServiceReference>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(int id, CancellationToken ct) => Ok(await tours.CatalogueService(User.FindFirstValue(ClaimTypes.NameIdentifier)!, id, ct));
}
