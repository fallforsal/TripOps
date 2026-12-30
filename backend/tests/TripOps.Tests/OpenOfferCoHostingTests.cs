using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TripOps.Service.Tours;

namespace TripOps.Tests;

public sealed partial class TourFlowTests
{
    [Fact]
    public async Task Open_request_supports_optional_co_hosting_from_accept_to_customer_selection()
    {
        await using var app = new App(withCloudinary: true);
        await app.Initialize();
        using var customer = await app.Login("customer");
        using var lead = await app.Login("agency");
        using var partner = await app.Login("other");

        var req = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);

        // Chưa nhận yêu cầu thì không mời đối tác được.
        Assert.Equal(HttpStatusCode.UnprocessableEntity,
            (await lead.PostAsJsonAsync($"{AgencyOpen}/{req.Id}/co-hosts", new InviteDesignCoHost("other", Segment: "Chặng Đà Lạt"))).StatusCode);

        // Sau khi bấm Nhận, Lead tùy chọn mời đối tác vào v1.
        var accepted = await Read<OpenRequestDto>(await lead.PostAsync($"{AgencyOpen}/{req.Id}/accept", null));
        Assert.Equal("accepted", accepted.State);

        var frames = new PricingTierInput[]
        {
            new("Người lớn", 12, 120, 1500000m, 0),
            new("Trẻ em", 2, 11, 1000000m, 1),
        };
        // Đảm bảo nếu plan_json từng lưu code = "0" vẫn không trùng tour_code khi tạo Tour.
        var existingWithZeroCode = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);
        await lead.PostAsync($"{AgencyOpen}/{existingWithZeroCode.Id}/accept", null);
        await lead.PutAsJsonAsync($"{AgencyOpen}/{existingWithZeroCode.Id}/plan",
            new OpenPlanInput(Complete() with { Code = "0", PricingTiers = frames, BasePrice = 1500000m }));
        await Read<OpenRequestDto>(await lead.PutAsJsonAsync($"{AgencyOpen}/{req.Id}/plan",
            new OpenPlanInput(Complete() with { Code = "0", Name = "Liên minh Đà Lạt", PricingTiers = frames, BasePrice = 1500000m }, Version: 1, CreateNewVersion: false)));

        var invited = await Read<DesignCoHostDto[]>(await lead.PostAsJsonAsync($"{AgencyOpen}/{req.Id}/co-hosts",
            new InviteDesignCoHost("other", Segment: "Chặng lưu trú & ẩm thực", Budget: 1200000m, Notes: "Mời phối hợp chặng 2", Version: 1)));
        Assert.Equal(2, invited.Length);
        Assert.Equal("pending", invited.Single(h => h.CompanyId == "other").Status);

        // Đối tác chưa nhận lời -> không cho gửi khách.
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await lead.PostAsync($"{AgencyOpen}/{req.Id}/send?version=1", null)).StatusCode);

        // Đối tác thấy lời mời trong danh sách /invitations và chấp nhận.
        var incoming = Assert.Single(await Read<OpenPartnerInvitationDto[]>(await partner.GetAsync($"{AgencyOpen}/invitations")));
        Assert.Equal((req.Id, "pending", "Chặng lưu trú & ẩm thực"), (incoming.RequestId, incoming.Invitations[0].Status, incoming.Invitations[0].Segment));

        Assert.Equal(HttpStatusCode.NoContent,
            (await partner.PostAsJsonAsync($"{AgencyOpen}/{req.Id}/co-hosts/decision?offerId={incoming.OfferId}",
                new DesignCoHostDecision("accept", Version: 1))).StatusCode);

        // Đối tác chưa nhập bảng giá chặng -> vẫn chặn gửi khách.
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await lead.PostAsync($"{AgencyOpen}/{req.Id}/send?version=1", null)).StatusCode);

        // Đối tác mở working-offer, thêm điểm tham quan & nhập bảng giá chặng của mình.
        var working = await Read<TourDto>(await partner.GetAsync($"{AgencyOpen}/{req.Id}/working-offer?offerId={incoming.OfferId}&version=1"));
        var leadFrames = working.Configuration.AgencyPricing!.Single(p => p.AgencyId == "agency").Tiers;
        var partnerTiers = leadFrames.Select(t => t with { PricePerGuest = t.MinAge == 12 ? 900000m : 500000m }).ToArray();
        var updatedDays = working.Configuration.Timelines!.Select((d, idx) => idx == 0
            ? d with { Activities = [.. (d.Activities ?? []), new("Điểm đối tác phụ trách", Id: "partner-open-act", AgencyId: "other", OrderIndex: (d.Activities?.Length ?? 0))] }
            : d).ToArray();

        var savedSegment = await Read<TourDto>(await partner.PutAsJsonAsync($"{AgencyOpen}/{req.Id}/segment?offerId={incoming.OfferId}",
            new DesignSegmentInput(working.Revision, updatedDays, partnerTiers, Version: 1)));
        Assert.Equal(2400000m, savedSegment.Configuration.BasePrice);
        Assert.Contains(savedSegment.Configuration.Timelines![0].Activities!, a => a.Id == "partner-open-act");

        // Lead gửi v1 cho khách -> tổng giá gộp = 1.5tr + 900k = 2.4tr/khách.
        var sent = await Read<OpenRequestDto>(await lead.PostAsync($"{AgencyOpen}/{req.Id}/send?version=1", null));
        Assert.Equal(("sent", 2400000m), (sent.State, sent.MyPricePerGuest));

        // Lead tạo v2 từ v1 và gỡ đối tác khỏi v2 -> v1 giữ nguyên, v2 trở lại solo.
        var v2 = await Read<OpenRequestDto>(await lead.PutAsJsonAsync($"{AgencyOpen}/{req.Id}/plan",
            new OpenPlanInput(savedSegment.Configuration with { Name = "Bản v2 tự làm", PricingTiers = leadFrames }, Version: 1, CreateNewVersion: true, Revision: sent.Revision)));
        Assert.Equal(2, v2.MyCurrentVersion);
        Assert.Equal(HttpStatusCode.NoContent,
            (await lead.DeleteAsync($"{AgencyOpen}/{req.Id}/co-hosts/other?version=2&reason=Lead+self+operated")).StatusCode);
        var v2Plan = await Read<TourConfiguration>(await lead.GetAsync($"{AgencyOpen}/{req.Id}/plan?version=2"));
        Assert.DoesNotContain(v2Plan.Timelines![0].Activities!, a => a.Id == "partner-open-act");

        // Khách xem danh sách báo giá thấy thông tin liên minh v1 ở Lead và chọn công ty này.
        var offers = await Read<OpenRequestOffersDto>(await customer.GetAsync($"{OpenRoot}/{req.Id}/offers"));
        var leadOffer = Assert.Single(offers.Offers);
        Assert.Equal(2400000m, leadOffer.PricePerGuest);
        Assert.Equal(2, leadOffer.Plan!.CoHosts!.Length);
        Assert.Null(leadOffer.Plan.AgencyPricing);

        var chosen = await Read<DesignRequestDto>(await customer.PostAsJsonAsync($"{OpenRoot}/{req.Id}/choose", new ChooseOfferInput("agency")));
        Assert.Equal("designed", chosen.Status);

        // Chuyển tiếp sang Thiết kế trực tiếp giữ nguyên đối tác & bảng giá ma trận trong Tour v1.
        var partnerDirectList = await Read<DesignRequestDto[]>(await partner.GetAsync("/api/v1/agency/tour-design-requests"));
        var directReq = Assert.Single(partnerDirectList, r => r.Id == req.Id);
        Assert.Contains(directReq.CoHosts!, h => h.CompanyId == "other" && h.Status == "accepted");
        var partnerWorkingTour = await Read<TourDto>(await partner.GetAsync($"/api/v1/agency/tour-design-requests/{req.Id}/working-tour?version=1"));
        Assert.Equal(2400000m, partnerWorkingTour.Configuration.BasePrice);
        Assert.Equal(900000m, partnerWorkingTour.Configuration.AgencyPricing!.Single(p => p.AgencyId == "other").Tiers.Single(t => t.MinAge == 12).PricePerGuest);
        Assert.Contains(partnerWorkingTour.Configuration.Timelines![0].Activities!, a => a.Id == "partner-open-act");
    }

    [Fact]
    public async Task Choosing_cohosted_open_offer_with_legacy_zero_code_succeeds_even_when_zero_code_tour_exists()
    {
        await using var app = new App(withCloudinary: true);
        await app.Initialize();
        using var customer = await app.Login("customer");
        using var lead = await app.Login("agency");
        using var partner = await app.Login("other");

        // Tạo sẵn 1 tour có tour_code = "0" giống dữ liệu cũ bị kẹt trong DB.
        await Read<TourDto>(await lead.PostAsJsonAsync(Root, Complete() with { Code = "0" }), HttpStatusCode.Created);

        var req = await Read<DesignRequestDto>(await SendOpen(customer), HttpStatusCode.Created);
        await Read<OpenRequestDto>(await lead.PostAsync($"{AgencyOpen}/{req.Id}/accept", null));
        var frames = new PricingTierInput[]
        {
            new("Người lớn", 12, 120, 1500000m, 0),
            new("Trẻ em", 2, 11, 1000000m, 1),
        };
        await Read<OpenRequestDto>(await lead.PutAsJsonAsync($"{AgencyOpen}/{req.Id}/plan",
            new OpenPlanInput(Complete() with { Code = "0", Name = "Liên minh mã 0", PricingTiers = frames, BasePrice = 1500000m }, Version: 1, CreateNewVersion: false)));
        await Read<DesignCoHostDto[]>(await lead.PostAsJsonAsync($"{AgencyOpen}/{req.Id}/co-hosts",
            new InviteDesignCoHost("other", Segment: "Chặng 2", Budget: 900000m, Version: 1)));
        var incoming = Assert.Single(await Read<OpenPartnerInvitationDto[]>(await partner.GetAsync($"{AgencyOpen}/invitations")));
        Assert.Equal(HttpStatusCode.NoContent,
            (await partner.PostAsJsonAsync($"{AgencyOpen}/{req.Id}/co-hosts/decision?offerId={incoming.OfferId}",
                new DesignCoHostDecision("accept", Version: 1))).StatusCode);
        var working = await Read<TourDto>(await partner.GetAsync($"{AgencyOpen}/{req.Id}/working-offer?offerId={incoming.OfferId}&version=1"));
        var partnerTiers = working.Configuration.AgencyPricing!.Single(p => p.AgencyId == "agency").Tiers
            .Select(t => t with { PricePerGuest = t.MinAge == 12 ? 900000m : 500000m }).ToArray();
        await Read<TourDto>(await partner.PutAsJsonAsync($"{AgencyOpen}/{req.Id}/segment?offerId={incoming.OfferId}",
            new DesignSegmentInput(working.Revision, working.Configuration.Timelines!, partnerTiers, Version: 1)));
        await Read<OpenRequestDto>(await lead.PostAsync($"{AgencyOpen}/{req.Id}/send?version=1", null));

        // Cố tình chèn "code":"0" vào plan_json để giả lập dữ liệu đã lưu từ trước khi sửa.
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TripOps.Data.TripOpsDbContext>();
            var offer = await db.TourRequestOffers.SingleAsync(o => o.TourDesignRequestId == req.Id);
            offer.PlanJson = offer.PlanJson!.Replace("\"code\":null", "\"code\":\"0\"");
            await db.SaveChangesAsync();
        }

        var chosen = await Read<DesignRequestDto>(await customer.PostAsJsonAsync($"{OpenRoot}/{req.Id}/choose", new ChooseOfferInput("agency")));
        Assert.Equal("designed", chosen.Status);
        var leadWorking = await Read<TourDto>(await lead.GetAsync($"/api/v1/agency/tour-design-requests/{req.Id}/working-tour?version=1"));
        Assert.StartsWith("TC-", leadWorking.Code);
    }
}
