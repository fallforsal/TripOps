namespace TripOps.Service.Bookings;

/// <summary>Canonical incident categories shared by the Guide API and Agency UI.</summary>
public static class IncidentTypeRules
{
    public static readonly IReadOnlyList<string> Allowed = [
        "HEALTH", "VEHICLE", "WEATHER", "CUSTOMER",
        "SECURITY", "SERVICE_PROVIDER", "SCHEDULE", "OTHER"
    ];

    private static readonly HashSet<string> Values = new(Allowed, StringComparer.Ordinal);

    /// <summary>Tên loại sự cố cho người dùng đọc.</summary>
    public static string Label(string incidentType) => incidentType switch
    {
        "HEALTH" => "sức khỏe", "VEHICLE" => "phương tiện", "WEATHER" => "thời tiết", "CUSTOMER" => "khách hàng",
        "SECURITY" => "an ninh", "SERVICE_PROVIDER" => "nhà cung cấp", "SCHEDULE" => "lịch trình", _ => "khác"
    };

    public static bool IsAllowed(string? incidentType) =>
        !string.IsNullOrWhiteSpace(incidentType) &&
        Values.Contains(incidentType.Trim().ToUpperInvariant());
}
