using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using TripOps.Service.Bookings;
using TripOps.Service.Contracts;
using TripOps.Service.Payments;
using TripOps.Service.Tours;

namespace TripOps.Tests;

// Điều khoản hợp đồng: bảng phí hủy và các điều do TripOps ban hành, áp dụng chung; booking giữ bản chụp lúc đặt.
public sealed partial class BookingFlowTests
{
    private static ContractTemplateRequest CustomTemplate(string? extra = "Khách mang theo CCCD bản gốc.") => new(
        [new CancellationTier(30, 10m), new CancellationTier(14, 40m), new CancellationTier(5, 80m)],
        "Mùa cao điểm Tết áp dụng như ngày thường.", extra);

    [Fact]
    public void Contract_terms_compute_fee_from_agency_tiers_with_fixed_platform_rules()
    {
        var terms = ContractTerms.Validate(CustomTemplate().Tiers, null, null);
        Assert.Equal(10m, terms.FeePercent(45, false));
        Assert.Equal(10m, terms.FeePercent(30, false));
        Assert.Equal(40m, terms.FeePercent(29, false));
        Assert.Equal(40m, terms.FeePercent(14, false));
        Assert.Equal(80m, terms.FeePercent(13, false));
        Assert.Equal(80m, terms.FeePercent(5, false));
        Assert.Equal(100m, terms.FeePercent(4, false)); // dưới mốc thấp nhất
        Assert.Equal(100m, terms.FeePercent(0, true));  // ngày khởi hành: luôn 100%
        Assert.Equal(0m, terms.FeePercent(20, true));   // 72 giờ cân nhắc vẫn là luật chung

        Assert.Equal(["Từ 30 ngày trở lên", "Từ 14 đến 29 ngày", "Từ 5 đến 13 ngày", "Từ 1 đến 4 ngày", "Ngày khởi hành hoặc không tham gia"],
            terms.TableRows().Select(r => r.Range));
        Assert.Equal(["10%", "40%", "80%", "100%", "100%"], terms.TableRows().Select(r => r.Fee));

        // Bảng mặc định TripOps: 20% / 40% / 60% / 80%, còn 1–2 ngày 100%.
        Assert.Equal(40m, CancellationPolicy.FeePercent(15, false));
        Assert.Equal(100m, CancellationPolicy.FeePercent(2, false));
        Assert.Same(ContractTerms.Default, ContractTerms.Parse(null));
        Assert.Same(ContractTerms.Default, ContractTerms.Parse("{not json"));
        var roundTrip = ContractTerms.Parse(ContractTerms.Validate(CustomTemplate().Tiers, "x", "y").ToJson());
        Assert.Equal((40m, "x", "y"), (roundTrip.FeePercent(20, false), roundTrip.CancellationNote, roundTrip.AdditionalTerms));
    }

    [Theory]
    [InlineData("empty")]
    [InlineData("duplicate")]
    [InlineData("lower-near-departure")]
    [InlineData("over-100")]
    [InlineData("zero-days")]
    public void Invalid_cancellation_tiers_are_rejected(string kind)
    {
        CancellationTier[] tiers = kind switch
        {
            "empty" => [],
            "duplicate" => [new(10, 20m), new(10, 30m)],
            "lower-near-departure" => [new(30, 50m), new(7, 20m)],
            "over-100" => [new(10, 120m)],
            _ => [new(0, 10m)],
        };
        var error = Assert.Throws<BookingException>(() => ContractTerms.Validate(tiers, null, null));
        Assert.Equal(422, error.Status);
    }

    [Fact]
    public void Contract_pdf_renders_with_agency_terms()
    {
        var data = new ContractData("HD-1", 1, DateTime.UtcNow, null, "Agency", null, null, null, null, [],
            "Khách", null, null, null, "BK1", "Tour", DateTime.UtcNow.Date, DateTime.UtcNow.Date.AddDays(2), 1,
            [("Khách", "Người lớn", 1000000m)], [new ContractDay(1, DateTime.UtcNow.Date, "Ngày 1", "Sáng", null)], 1000000m,
            [("Đợt 1 – đặt cọc", 500000m, "hôm nay")], ContractTerms.Validate(CustomTemplate().Tiers, "Ghi chú", "Điều khoản 1\nĐiều khoản 2"));
        var pdf = ContractPdf.Generate(data);
        Assert.True(pdf.Length > 1000);
        Assert.Equal("%PDF", System.Text.Encoding.ASCII.GetString(pdf, 0, 4));
    }

    [Fact]
    public void Clauses_keep_only_real_edits_and_fall_back_to_default()
    {
        var payment = ContractClauses.Get(ContractClauses.Payment).DefaultText;
        var terms = ContractTerms.Validate(CustomTemplate().Tiers, null, null, new Dictionary<string, string?>
        {
            [ContractClauses.Duties] = "  • Bên A: đón khách tại khách sạn.\r\n• Bên B: đúng giờ.  ",
            [ContractClauses.Payment] = payment + "\n",   // trùng bản mặc định → không lưu
            [ContractClauses.Changes] = "   ",             // để trống → dùng mặc định
        });
        Assert.Equal(["duties"], terms.Clauses!.Keys);
        Assert.Equal("• Bên A: đón khách tại khách sạn.\n• Bên B: đúng giờ.", terms.ClauseText(ContractClauses.Duties));
        Assert.Equal(payment, terms.ClauseText(ContractClauses.Payment));
        Assert.False(terms.IsCustomClause(ContractClauses.Changes));
        var parsed = ContractTerms.Parse(terms.ToJson());
        Assert.Equal(terms.ClauseText(ContractClauses.Duties), parsed.ClauseText(ContractClauses.Duties));
        Assert.Null(ContractTerms.Validate(CustomTemplate().Tiers, null, null, new Dictionary<string, string?>()).Clauses);

        Assert.Equal(422, Assert.Throws<BookingException>(() => ContractTerms.Validate(CustomTemplate().Tiers, null, null,
            new Dictionary<string, string?> { ["parties"] = "x" })).Status);
        Assert.Equal(422, Assert.Throws<BookingException>(() => ContractTerms.Validate(CustomTemplate().Tiers, null, null,
            new Dictionary<string, string?> { [ContractClauses.Closing] = new string('a', ContractClauses.MaxLength + 1) })).Status);

        var data = new ContractData("HD-2", 1, DateTime.UtcNow, null, "Agency", null, null, null, null, [],
            "Khách", null, null, null, "BK2", "Tour", DateTime.UtcNow.Date, DateTime.UtcNow.Date.AddDays(2), 1,
            [("Khách", "Người lớn", 1000000m)], [], 1000000m, [], terms);
        Assert.Equal("%PDF", System.Text.Encoding.ASCII.GetString(ContractPdf.Generate(data), 0, 4));
    }

    [Fact]
    public async Task Every_tour_uses_the_tripops_policy_and_a_saved_agency_template_no_longer_applies()
    {
        var clock = new TestClock { Fixed = DateTime.UtcNow };
        using var app = PayOsApp(new FakePayOs(), clock); await app.Initialize();
        // Mẫu Agency lưu trước đây (0% tới sát ngày) không còn được dùng cho tour hay đơn mới.
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TripOps.Data.TripOpsDbContext>();
            var agencyId = db.Users.Single(u => u.Email == "agency1@example.test").Id;
            db.AgencyContractTemplates.Add(new TripOps.Data.Entities.AgencyContractTemplate
            {
                AgencyId = agencyId, Name = "Cũ", IsActive = true,
                CancellationTiers = ContractTerms.Validate([new CancellationTier(1, 0m)], null, null).TiersJson(),
            });
            await db.SaveChangesAsync();
        }

        var tour = (await app.CreateClient().GetFromJsonAsync<PublicTourDto>("/api/v1/tours/1"))!;
        Assert.True(tour.CancellationPolicy!.IsDefault);
        Assert.Equal(["20%", "40%", "60%", "80%", "100%", "100%"], tour.CancellationPolicy.Rows.Select(r => r.Fee));

        var (customer, _, booking) = await ApprovedBooking(app, Sample() with { StartDate = DateTime.UtcNow.Date.AddDays(20) });
        await Read<BookingDto>(await customer.PostAsJsonAsync($"/api/v1/bookings/{booking.Id}/deposit", new BookingDepositRequest(1500000, "DEP-T1", null)));
        clock.Fixed = clock.Fixed.Value.AddDays(4);
        var quote = (await customer.GetFromJsonAsync<CancellationQuoteDto>($"/api/v1/bookings/{booking.Id}/cancellation-quote"))!;
        Assert.Equal(40m, quote.FeePercent);        // còn 16 ngày
        Assert.Equal(1200000m, quote.Fee);          // 40% × 3.000.000đ
        Assert.Equal(300000m, quote.RefundAmount);
    }
}
