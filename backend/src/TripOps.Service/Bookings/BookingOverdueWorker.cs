using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace TripOps.Service.Bookings;

/// <summary>
/// Tác vụ chạy ngầm: cứ 5 phút quét một lần, tự hủy đơn đã duyệt quá hạn thanh toán mà khách chưa trả đồng nào
/// (xem <see cref="BookingService.CancelOverdueUnpaid"/>). Đơn đã có tiền không bị tự hủy.
/// </summary>
public sealed class BookingOverdueWorker(IServiceScopeFactory scopes, ILogger<BookingOverdueWorker> logger) : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromMinutes(5);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            // Chờ API khởi động xong rồi mới quét lần đầu.
            await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken);
            using var timer = new PeriodicTimer(Interval);
            do
            {
                try
                {
                    using var scope = scopes.CreateScope();
                    var cancelled = await scope.ServiceProvider.GetRequiredService<BookingService>().CancelOverdueUnpaid(stoppingToken);
                    if (cancelled > 0)
                        logger.LogInformation("Auto-cancelled {Count} overdue unpaid booking(s).", cancelled);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception exception)
                {
                    // Không để lỗi một lượt làm dừng cả API; lượt sau thử lại.
                    logger.LogError(exception, "Overdue booking cancellation run failed.");
                }
            } while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }
}
