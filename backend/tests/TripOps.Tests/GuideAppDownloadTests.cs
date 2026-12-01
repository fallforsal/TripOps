using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.AspNetCore.Hosting;

namespace TripOps.Tests;

public sealed partial class BookingFlowTests
{
    [Fact]
    public async Task GuideAppDownload_RequiresGuideAndServesTheConfiguredApk()
    {
        var apkPath = Path.Combine(Path.GetTempPath(), $"tripops-guide-{Guid.NewGuid():N}.apk");
        try
        {
            using var app = new App(builder => builder.ConfigureAppConfiguration((_, config) =>
                config.AddInMemoryCollection(new Dictionary<string, string?> { ["GuideApp:ApkPath"] = apkPath })));
            await app.Initialize();

            const string appUrl = "/api/v1/guide/app";
            const string downloadUrl = appUrl + "/apk";
            using var anonymous = app.CreateClient();
            using var agency = await app.Client("agency1@example.test");
            using var admin = await app.Client("admin1@example.test");
            using var guide = await app.Client("guide1@example.test");
            foreach (var url in new[] { appUrl, downloadUrl })
            {
                Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync(url)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await agency.GetAsync(url)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await admin.GetAsync(url)).StatusCode);
            }

            Assert.False((await guide.GetFromJsonAsync<AppAvailability>(appUrl))!.Available);
            Assert.Equal(HttpStatusCode.NotFound, (await guide.GetAsync(downloadUrl)).StatusCode);

            var contents = new byte[] { 0x50, 0x4b, 0x03, 0x04 };
            await File.WriteAllBytesAsync(apkPath, contents);

            var availability = await guide.GetFromJsonAsync<AppAvailability>(appUrl);
            Assert.True(availability!.Available);
            Assert.Equal(contents.LongLength, availability.SizeBytes);

            using var download = await guide.GetAsync(downloadUrl);
            download.EnsureSuccessStatusCode();
            Assert.Equal("application/vnd.android.package-archive", download.Content.Headers.ContentType?.MediaType);
            Assert.Equal("tripops-guide.apk", download.Content.Headers.ContentDisposition?.FileName?.Trim('"'));
            Assert.True(download.Headers.CacheControl?.NoStore);
            Assert.Equal(contents, await download.Content.ReadAsByteArrayAsync());
        }
        finally
        {
            File.Delete(apkPath);
        }
    }

    private sealed record AppAvailability(bool Available, long? SizeBytes);
}
