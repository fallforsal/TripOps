using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace TripOps.Service.Settlements;

/// <summary>
/// Tác vụ chạy ngầm cho ký quỹ / hoàn tiền ứng: cứ WorkerIntervalMinutes phút một lần hết hạn yêu cầu hủy 48 giờ, nhắc hạn,
/// đánh dấu quá hạn, phát hiện Agency bỏ tour. Không chuyển tiền ra nên luôn chạy; chỉ tự xử lý vi phạm (giữ ký quỹ,
/// khóa Agency, hủy đơn) khi Settlement:AutoEnforceEnabled = true.
/// </summary>
public sealed class AgencyLiabilityWorker(IServiceScopeFactory scopes, SettlementOptions options, ILogger<AgencyLiabilityWorker> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.AutoEnforceEnabled)
            logger.LogInformation("Agency violations are only reported to admins (Settlement:AutoEnforceEnabled = false).");
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(45), stoppingToken);
            using var timer = new PeriodicTimer(TimeSpan.FromMinutes(options.WorkerIntervalMinutes));
            do
            {
                try
                {
                    using var scope = scopes.CreateScope();
                    var result = await scope.ServiceProvider.GetRequiredService<AgencyLiabilityService>().Run(stoppingToken);
                    if (result.Expired + result.Reminded + result.Overdue + result.AbandonFlagged + result.Enforced > 0 || result.Errors.Count > 0)
                        logger.LogInformation("Agency liability run: {Expired} expired, {Reminded} reminded, {Overdue} overdue, {Flagged} abandon flagged, {Enforced} enforced, {Errors} errors.",
                            result.Expired, result.Reminded, result.Overdue, result.AbandonFlagged, result.Enforced, result.Errors.Count);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception exception)
                {
                    logger.LogError(exception, "Agency liability run failed.");
                }
            } while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }
}
