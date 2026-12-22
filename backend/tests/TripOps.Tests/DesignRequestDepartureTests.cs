using System.Net;
using System.Net.Http.Json;
using TripOps.Service.Tours;
namespace TripOps.Tests;
public sealed partial class TourFlowTests
{
    [Fact]
    public async Task Open_request_keeps_departure_province_for_customer()
    {
        await using var app = new App(); await app.Initialize();
        using var customer = await app.Login("customer");
        var input = new CreateOpenRequestInput("Customer", "customer@example.test", "0900000000",
            DateTime.UtcNow.Date.AddDays(20), 4, Complete(), BudgetPerPerson: 2000000m, DepartureProvinceCode: "tp_hcm");
        var created = await Read<DesignRequestDto>(await customer.PostAsJsonAsync(OpenRoot, input), HttpStatusCode.Created);
        Assert.Equal("TP_HCM", created.DepartureProvinceCode);
        Assert.Equal("TP. Hồ Chí Minh", created.DepartureProvinceName);
        var seen = Assert.Single(await Read<DesignRequestDto[]>(await customer.GetAsync("/api/v1/tour-design-requests")));
        Assert.Equal("TP. Hồ Chí Minh", seen.DepartureProvinceName);

        var invalid = input with { DepartureProvinceCode = "ATLANTIS" };
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await customer.PostAsJsonAsync(OpenRoot, invalid)).StatusCode);
    }
}
