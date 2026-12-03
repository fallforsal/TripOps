using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace TripOps.Api.Controllers;

[ApiController, Authorize(Roles = "guide"), Route("api/v1/guide/app"), Tags("Guide Operations")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class GuideAppController(IWebHostEnvironment environment, IConfiguration configuration) : ControllerBase
{
    private const string FileName = "tripops-guide.apk";
    public sealed record GuideAppAvailability(bool Available, long? SizeBytes);

    [HttpGet]
    [EndpointSummary("Check whether the Android guide app is available")]
    public ActionResult<GuideAppAvailability> Availability()
    {
        var file = ApkFile();
        var size = file.Exists ? file.Length : 0;
        return Ok(new GuideAppAvailability(size > 0, size > 0 ? size : null));
    }

    [HttpGet("apk")]
    [EndpointSummary("Download the Android guide app")]
    [Produces("application/vnd.android.package-archive")]
    public IActionResult Download()
    {
        var file = ApkFile();
        if (!file.Exists || file.Length == 0) return NotFound();

        Response.Headers.XContentTypeOptions = "nosniff";
        return PhysicalFile(file.FullName, "application/vnd.android.package-archive", FileName,
            enableRangeProcessing: true);
    }

    private FileInfo ApkFile()
    {
        var configuredPath = configuration["GuideApp:ApkPath"];
        var path = string.IsNullOrWhiteSpace(configuredPath)
            ? Path.Combine("App_Data", "downloads", FileName)
            : configuredPath;
        return new FileInfo(Path.GetFullPath(path, environment.ContentRootPath));
    }
}
