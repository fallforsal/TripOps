using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace TripOps.Api.Infrastructure;

[AttributeUsage(AttributeTargets.Class)]
public sealed class RequireGuidePasswordChangeAttribute : ActionFilterAttribute
{
    internal static readonly object PendingPasswordChange = new();

    public override void OnActionExecuting(ActionExecutingContext context)
    {
        var http = context.HttpContext;
        var configuration = http.RequestServices.GetRequiredService<IConfiguration>();
        if (!configuration.GetValue<bool>("GuidePassword:EnforceOnboarding") ||
            !http.Items.ContainsKey(PendingPasswordChange))
            return;

        context.Result = new ObjectResult(new ProblemDetails
        {
            Title = "Vui lòng đổi mật khẩu tạm trước khi sử dụng ứng dụng HDV.",
            Status = StatusCodes.Status403Forbidden,
            Extensions = { ["code"] = "PASSWORD_CHANGE_REQUIRED" }
        }) { StatusCode = StatusCodes.Status403Forbidden };
    }
}
