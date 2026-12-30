using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using TripOps.Data.Entities;
using TripOps.Service.Tours;
namespace TripOps.Tests;
public sealed partial class TourFlowTests
{
    [Fact]
    public async Task Receiving_design_request_does_not_invite_any_other_agency()
    {
        await using var app=new App();await app.Initialize();
        using var customer=await app.Login("customer");using var lead=await app.Login("agency");using var partner=await app.Login("other");
        var request=await DesignRequest(app);
        Assert.Empty(await Read<DesignRequestDto[]>(await partner.GetAsync("/api/v1/agency/tour-design-requests")));
        var hosts=await Read<DesignCoHostDto[]>(await lead.GetAsync($"/api/v1/agency/tour-design-requests/{request.Id}/co-hosts"));
        Assert.Equal("agency",Assert.Single(hosts).CompanyId);Assert.Equal("lead",hosts[0].Role);
        var tour=await Read<TourDto>(await lead.PutAsJsonAsync($"/api/v1/agency/tour-design-requests/{request.Id}/tour",new SaveDesignTourInput(null,Complete())));
        Assert.Equal("agency",Assert.Single(tour.Configuration.CoHosts!).CompanyId);
        await app.Inspect(async db=>{
            var host=Assert.Single(await db.TourDesignRequestAgencies.Where(a=>a.TourDesignRequestId==request.Id).ToListAsync());
            Assert.True(host.IsHost);Assert.Equal("agency",host.AgencyId);Assert.Equal("accepted",host.Status);
            Assert.False(await db.WorkflowNotifications.AnyAsync(n=>n.RequestId==request.Id && n.UserId=="other"));
            Assert.Equal("agency",Assert.Single(await db.TourVersionAgencies.Where(a=>a.TourVersion.TourId==tour.Id).ToListAsync()).AgencyId);
        });
    }
    [Fact]
    public async Task Co_host_invitation_timestamps_are_serialized_as_utc()
    {
        await using var app=new App();await app.Initialize();
        using var customer=await app.Login("customer");using var lead=await app.Login("agency");using var partner=await app.Login("other");
        var request=await DesignRequest(app);var root=$"/api/v1/agency/tour-design-requests/{request.Id}";
        await Read<TourDto>(await lead.PutAsJsonAsync(root+"/tour",new SaveDesignTourInput(null,Complete(),true)));
        await Read<DesignCoHostDto[]>(await lead.PostAsJsonAsync(root+"/co-hosts",new InviteDesignCoHost("other")));

        var coHostsJson=await (await lead.GetAsync(root+"/co-hosts")).Content.ReadAsStringAsync();
        using var coHostsDoc=System.Text.Json.JsonDocument.Parse(coHostsJson);
        var partnerJson=coHostsDoc.RootElement.EnumerateArray().Single(e=>e.GetProperty("companyId").GetString()=="other");
        Assert.EndsWith("Z",partnerJson.GetProperty("invitedAt").GetString()!);

        var requestsJson=await (await partner.GetAsync("/api/v1/agency/tour-design-requests")).Content.ReadAsStringAsync();
        using var requestsDoc=System.Text.Json.JsonDocument.Parse(requestsJson);
        var reqJson=requestsDoc.RootElement.EnumerateArray().Single(e=>e.GetProperty("id").GetInt32()==request.Id);
        var inviteJson=reqJson.GetProperty("collaborationInvitations").EnumerateArray().Single();
        Assert.EndsWith("Z",inviteJson.GetProperty("invitedAt").GetString()!);
    }
}
