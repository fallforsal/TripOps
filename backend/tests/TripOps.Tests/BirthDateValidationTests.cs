using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using TripOps.Service.Bookings;

namespace TripOps.Tests;

// Ngày sinh sai (không có thật, tương lai, quá xa) phải trả câu tiếng Việt ngắn, không lộ lỗi JSON của ASP.NET.
public sealed partial class BookingFlowTests
{
    [Theory]
    [InlineData("1990-02-30")]
    [InlineData("1992-13-05")]
    [InlineData("abc")]
    public async Task Impossible_birth_date_returns_a_short_vietnamese_message(string birth)
    {
        using var app = new App();
        await app.Initialize();
        var customer = await app.Client("customer1@example.test");
        var body = JsonSerializer.SerializeToNode(Sample(), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        body["participants"]![0]!["dateOfBirth"] = birth;

        var response = await customer.PostAsync("/api/v1/bookings", new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var errors = (await response.Content.ReadFromJsonAsync<JsonObject>())!["errors"]!.AsObject();
        var messages = errors.SelectMany(e => e.Value!.AsArray().Select(m => m!.GetValue<string>())).ToArray();
        Assert.Equal(["Ngày sinh của hành khách thứ 1 không hợp lệ. Vui lòng nhập ngày có thật theo dạng YYYY-MM-DD."], messages);
    }

    [Fact]
    public async Task Birth_date_before_1900_is_rejected()
    {
        using var app = new App();
        await app.Initialize();
        var customer = await app.Client("customer1@example.test");

        var response = await customer.PostAsJsonAsync("/api/v1/bookings",
            Sample(new ParticipantInput("Vũ Thị Phương", null, new DateTime(1850, 1, 1), "Nữ", null, null)));

        Assert.Equal((HttpStatusCode)422, response.StatusCode);
        Assert.Contains("Ngày sinh của Vũ Thị Phương không hợp lệ.", await response.Content.ReadAsStringAsync());
    }
}
