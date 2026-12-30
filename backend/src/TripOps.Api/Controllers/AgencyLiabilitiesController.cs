using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TripOps.Service.Settlements;

namespace TripOps.Api.Controllers;

/// <summary>Agency: ký quỹ, các khoản phải hoàn tiền ứng, công nợ. Thu qua payOS là TIỀN THẬT.</summary>
[ApiController, Authorize(Roles = "agency"), Route("api/v1/agency/liabilities")]
[Tags("Agency Liabilities")]
public sealed class AgencyLiabilitiesController(AgencyLiabilityService liabilities) : ControllerBase
{
    private string Actor => User.FindFirstValue(ClaimTypes.NameIdentifier)!;

    [HttpGet]
    [EndpointSummary("Deposit balance, required deposit, advance repayments and debt of the signed-in agency")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(CancellationToken ct) => Ok(await liabilities.Overview(Actor, ct));

    [HttpPost("deposit/checkout")]
    [EndpointSummary("Open a payOS link to pay the deposit (by default exactly the missing part)")]
    [ProducesResponseType<AgencyCheckoutDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    [ProducesResponseType(StatusCodes.Status502BadGateway)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<IActionResult> Deposit(DepositTopupInput input, CancellationToken ct) => Ok(await liabilities.StartDeposit(Actor, input, ct));

    [HttpPost("deposit/{id:int}/sync")]
    [EndpointSummary("Ask payOS whether the deposit payment went through")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> SyncDeposit(int id, CancellationToken ct) => Ok(await liabilities.Sync(Actor, "deposit", id, ct));

    [HttpPost("deposit/refund-request")]
    [EndpointSummary("Ask TripOps to return the deposit when the agency stops using the platform")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> RefundRequest(DepositRefundInput input, CancellationToken ct) => Ok(await liabilities.RequestDepositRefund(Actor, input, ct));

    [HttpPost("repayments/{id:int}/checkout")]
    [EndpointSummary("Open a payOS link to repay an advance")]
    [ProducesResponseType<AgencyCheckoutDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> Repay(int id, CancellationToken ct) => Ok(await liabilities.StartRepayment(Actor, id, ct));

    [HttpPost("repayments/{id:int}/sync")]
    [EndpointSummary("Ask payOS whether the advance repayment went through")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> SyncRepayment(int id, CancellationToken ct) => Ok(await liabilities.Sync(Actor, "repayment", id, ct));

    [HttpPost("repayments/{id:int}/withdraw")]
    [EndpointSummary("Withdraw a cancellation request and confirm the agency still runs the tour")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> Withdraw(int id, CancellationToken ct) => Ok(await liabilities.WithdrawCancel(Actor, id, ct));
}

/// <summary>Admin: ký quỹ, hoàn tiền ứng, công nợ và xử lý vi phạm của các Agency.</summary>
[ApiController, Authorize(Roles = "admin"), Route("api/v1/admin/agency-liabilities")]
[Tags("Agency Liabilities")]
public sealed class AdminAgencyLiabilitiesController(AgencyLiabilityService liabilities) : ControllerBase
{
    private string Actor => User.FindFirstValue(ClaimTypes.NameIdentifier)!;

    [HttpGet]
    [EndpointSummary("Deposit, debt and overdue repayments of every agency")]
    [ProducesResponseType<IReadOnlyList<AgencyLiabilityRowDto>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken ct) => Ok(await liabilities.AdminList(ct));

    [HttpGet("{agencyId}")]
    [EndpointSummary("Deposit ledger, repayments and debt of one agency")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(string agencyId, CancellationToken ct) => Ok(await liabilities.Overview(agencyId, ct));

    [HttpPut("{agencyId}/deposit-required")]
    [EndpointSummary("Set the deposit the agency must keep")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> SetRequired(string agencyId, DepositRequiredInput input, CancellationToken ct) =>
        Ok(await liabilities.SetRequired(Actor, agencyId, input, ct));

    [HttpPost("{agencyId}/deposits")]
    [EndpointSummary("Record a deposit the agency paid by bank transfer")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> RecordDeposit(string agencyId, LiabilityManualInput input, CancellationToken ct) =>
        Ok(await liabilities.RecordDeposit(Actor, agencyId, input, ct));

    [HttpPost("deposits/{id:int}/refund-complete")]
    [EndpointSummary("Record that TripOps transferred the deposit back to the agency")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> CompleteRefund(int id, LiabilityManualInput input, CancellationToken ct) =>
        Ok(await liabilities.CompleteDepositRefund(Actor, id, input, ct));

    [HttpPost("repayments/{id:int}/manual")]
    [EndpointSummary("Record an advance repayment the agency made by bank transfer")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> RecordRepayment(int id, LiabilityManualInput input, CancellationToken ct) =>
        Ok(await liabilities.RecordRepayment(Actor, id, input, ct));

    [HttpPost("repayments/{id:int}/enforce")]
    [EndpointSummary("Handle the violation: cancel upcoming bookings with full refunds, ban the agency, take the deposit for the debt")]
    [ProducesResponseType<AgencyLiabilityDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> Enforce(int id, LiabilityEnforceInput input, CancellationToken ct) =>
        Ok(await liabilities.Enforce(Actor, id, input.Reason, ct));

    [HttpPost("run")]
    [EndpointSummary("Run the deadline check now (expire cancellation requests, mark overdue repayments)")]
    [ProducesResponseType<AgencyLiabilityRunDto>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Run(CancellationToken ct) => Ok(await liabilities.Run(ct));
}
