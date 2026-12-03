using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Google.Apis.Auth.OAuth2;
using Microsoft.Extensions.Configuration;
using TripOps.Data.Entities;

namespace TripOps.Api.Infrastructure;

public interface INotificationPushGateway
{
    bool Enabled { get; }
    Task<bool> SendAsync(NotificationDeviceToken device, WorkflowNotification notification, CancellationToken ct);
}

/// <summary>Firebase Cloud Messaging HTTP v1 using a configured service account or ADC.</summary>
public sealed class FcmPushGateway(
    HttpClient http, IConfiguration config, IWebHostEnvironment environment,
    ILogger<FcmPushGateway> logger) : INotificationPushGateway
{
    private const string Scope = "https://www.googleapis.com/auth/firebase.messaging";
    private readonly string _projectId = config["Firebase:ProjectId"]?.Trim() ?? "";
    private readonly SemaphoreSlim _credentialLock = new(1, 1);
    private GoogleCredential? _credential;

    public bool Enabled => !string.IsNullOrWhiteSpace(_projectId);

    private async Task<GoogleCredential> LoadCredential(CancellationToken ct)
    {
        const string credentialsKey = "GOOGLE_APPLICATION_CREDENTIALS";
        var configuredPath = config[credentialsKey]?.Trim();
        if (string.IsNullOrEmpty(configuredPath) ||
            !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable(credentialsKey)))
            return await GoogleCredential.GetApplicationDefaultAsync(ct);

        var path = Path.GetFullPath(configuredPath, environment.ContentRootPath);
        var account = await CredentialFactory.FromFileAsync<ServiceAccountCredential>(path, ct);
        return account.ToGoogleCredential();
    }

    private async Task<string> AccessToken(CancellationToken ct)
    {
        if (_credential is null)
        {
            await _credentialLock.WaitAsync(ct);
            try
            {
                _credential ??= (await LoadCredential(ct)).CreateScoped(Scope);
            }
            finally { _credentialLock.Release(); }
        }
        return await _credential.UnderlyingCredential.GetAccessTokenForRequestAsync(cancellationToken: ct);
    }

    /// <returns>False if the token is permanently invalid and should be removed.</returns>
    public async Task<bool> SendAsync(NotificationDeviceToken device, WorkflowNotification notification, CancellationToken ct)
    {
        if (!Enabled) return true;
        var uri = $"https://fcm.googleapis.com/v1/projects/{Uri.EscapeDataString(_projectId)}/messages:send";
        var content = NotificationPushContent.Build(notification);
        var payload = new
        {
            message = new
            {
                // Flutter Messaging 17 registers a Firebase Installation ID (FID).
                fid = device.Token,
                notification = new { title = content.Title, body = content.Body },
                data = new Dictionary<string, string>
                {
                    ["notificationId"] = notification.Id.ToString(),
                    ["bookingId"] = notification.BookingId?.ToString() ?? "",
                    ["requestId"] = notification.RequestId?.ToString() ?? ""
                },
                android = new
                {
                    priority = "high",
                    notification = new { icon = "ic_stat_tripops", color = "#096B69" }
                }
            }
        };
        using var request = new HttpRequestMessage(HttpMethod.Post, uri)
        {
            Content = JsonContent.Create(payload)
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await AccessToken(ct));
        using var response = await http.SendAsync(request, ct);
        if (response.IsSuccessStatusCode) return true;
        var body = await response.Content.ReadAsStringAsync(ct);
        if (body.Contains("UNREGISTERED", StringComparison.OrdinalIgnoreCase))
        {
            logger.LogInformation("Deleting invalid FCM device registration id {DeviceId}", device.Id);
            return false;
        }
        // No logging of token or response body (may contain sensitive diagnostics).
        throw new HttpRequestException($"FCM HTTP {(int)response.StatusCode} for push registration {device.Id}",
            null, response.StatusCode);
    }
}
