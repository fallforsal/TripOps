using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
namespace TripOps.Service.Accounts;
public sealed class CloudinaryStorage(HttpClient http, IConfiguration config, IHostEnvironment environment)
{
    private string Setting(string key) => config[$"Cloudinary:{key}"] is { Length: > 0 } value ? value
        : throw new AccountException(503, "Hệ thống chưa sẵn sàng nhận ảnh. Vui lòng liên hệ TripOps.");
    public async Task<string> Upload(string userId, byte[] bytes, string mime, CancellationToken ct)
        => await UploadImage(userId, bytes, mime, "licenses", authenticated: true, ct);

    public async Task<string> UploadTourImage(string agencyId, byte[] bytes, string mime, CancellationToken ct)
        => await UploadImage(agencyId, bytes, mime, "tours", authenticated: false, ct);

    public async Task<string> UploadServiceImage(string providerId, byte[] bytes, string mime, CancellationToken ct)
        => await UploadImage(providerId, bytes, mime, "services", authenticated: false, ct);

    /// <summary>Private check-in evidence. Signed delivery URLs in production.</summary>
    public Task<string> UploadGuideCheckinImage(string guideId, byte[] bytes, string mime, CancellationToken ct)
        => UploadImage(guideId, bytes, mime, "guide-checkins", authenticated: true, ct, allowWebp: true);

    /// <summary>Private incident evidence, separate from location check-in photos.</summary>
    public Task<string> UploadGuideIncidentImage(string guideId, byte[] bytes, string mime, CancellationToken ct)
        => UploadImage(guideId, bytes, mime, "guide-incidents", authenticated: true, ct, allowWebp: true);

    /// <summary>Ảnh bằng chứng khiếu nại: riêng tư (chỉ khách đó và Admin xem), thư mục theo id khách.</summary>
    public Task<string> UploadComplaintImage(string customerId, byte[] bytes, string mime, CancellationToken ct)
        => UploadImage(customerId, bytes, mime, "complaints", authenticated: true, ct, allowWebp: true);

    public async Task<string> UploadGuideImage(string guideId, byte[] bytes, string mime, CancellationToken ct)
    {
        if (bytes.Length is <= 0 or > 2 * 1024 * 1024) throw new AccountException(400, "Ảnh chân dung tối đa 2 MB.");
        return await UploadImage(guideId, bytes, mime, "guides", authenticated: false, ct, allowWebp: true);
    }

    private async Task<string> UploadImage(string userId, byte[] bytes, string mime, string folder, bool authenticated, CancellationToken ct, bool allowWebp = false)
    {
        var png = bytes.Length >= 8 && bytes.AsSpan(0,8).SequenceEqual(new byte[] {137,80,78,71,13,10,26,10});
        var jpg = bytes.Length >= 3 && bytes[0] == 255 && bytes[1] == 216 && bytes[2] == 255;
        var webp = allowWebp && bytes.Length >= 12 && Encoding.ASCII.GetString(bytes, 0, 4) == "RIFF" && Encoding.ASCII.GetString(bytes, 8, 4) == "WEBP";
        if (bytes.Length > 5 * 1024 * 1024 || !(png && mime == "image/png" || jpg && mime == "image/jpeg" || webp && mime == "image/webp"))
            throw new AccountException(400, "Chỉ nhận ảnh PNG/JPEG tối đa 5 MB.");
        if (environment.IsDevelopment() && config.GetValue<bool>("Storage:UseLocal"))
        {
            if (!Regex.IsMatch(userId, @"^[a-zA-Z0-9-]{1,36}$")) throw new AccountException(400,"Invalid owner.");
            var name = Guid.NewGuid().ToString("N") + (png ? ".png" : webp ? ".webp" : ".jpg");
            var directory = Path.Combine(environment.ContentRootPath,"App_Data","uploads",folder,userId);
            Directory.CreateDirectory(directory);
            await File.WriteAllBytesAsync(Path.Combine(directory,name),bytes,ct);
            return $"/api/v1/files/{folder}/{userId}/{name}";
        }
        var cloud = Setting("CloudName"); var key = Setting("ApiKey"); var secret = Setting("ApiSecret");
        using var body = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes); file.Headers.ContentType = new MediaTypeHeaderValue(mime);
        body.Add(file, "file", "image" + (png ? ".png" : webp ? ".webp" : ".jpg"));
        body.Add(new StringContent($"tripops/{folder}/{userId}/{Guid.NewGuid():N}"), "public_id");
        if (authenticated) body.Add(new StringContent("authenticated"), "type");
        using var request = new HttpRequestMessage(HttpMethod.Post, $"https://api.cloudinary.com/v1_1/{Uri.EscapeDataString(cloud)}/image/upload") { Content = body };
        request.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{key}:{secret}")));
        using var response = await Send(request, ct);
        if (!response.IsSuccessStatusCode) throw new AccountException(502, "Không thể tải ảnh lên Cloudinary. Vui lòng thử lại.");
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct));
        var url = json.RootElement.GetProperty("secure_url").GetString();
        if (url is null || url.Length > 2048 || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            throw new AccountException(502, "Cloudinary returned an invalid image URL.");
        return url;
    }
    private async Task<HttpResponseMessage> Send(HttpRequestMessage request, CancellationToken ct)
    {
        try { return await http.SendAsync(request, ct); }
        catch (HttpRequestException) { throw new AccountException(502, "Không kết nối được Cloudinary."); }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested)
        { throw new AccountException(504, "Cloudinary phản hồi quá lâu. Vui lòng thử lại."); }
    }
    public string? DeliveryUrl(string? url)
    {
        if (url is null || !url.Contains("/image/authenticated/")) return url;

        // Nếu URL đã có sẵn chữ ký hợp lệ (vd /image/authenticated/s--...--/) thì trả về luôn, không ký đè
        if (Regex.IsMatch(url, @"/image/authenticated/s--[^/]+--/"))
            return url;

        var start = url.IndexOf("/image/authenticated/", StringComparison.Ordinal) + "/image/authenticated/".Length;
        var path = url[start..];
        var digest = SHA1.HashData(Encoding.UTF8.GetBytes(path + Setting("ApiSecret")));
        var signature = Convert.ToBase64String(digest).Replace('+', '-').Replace('/', '_')[..8];
        return url[..start] + $"s--{signature}--/" + url[start..];
    }
}
