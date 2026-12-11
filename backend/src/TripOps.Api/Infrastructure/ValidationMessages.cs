using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace TripOps.Api.Infrastructure;

// JSON sai kiểu (vd ngày sinh "1990-02-30") làm ASP.NET trả câu tiếng Anh dài kèm đường dẫn JSON.
// Đổi các lỗi đó thành câu tiếng Việt ngắn; lỗi kiểm tra thông thường giữ nguyên.
public static partial class ValidationMessages
{
    public static Dictionary<string, string[]> Friendly(ModelStateDictionary state)
    {
        var errors = state.Where(e => e.Value is { Errors.Count: > 0 })
            .ToDictionary(e => e.Key, e => e.Value!.Errors.Select(x => x.ErrorMessage).ToArray());
        var json = errors.Keys.Where(k => k.StartsWith('$')).ToArray();
        if (json.Length == 0) return errors;
        // Khi thân request không đọc được, ASP.NET thêm lỗi "The request field is required." cho cả tham số: bỏ đi.
        return json.ToDictionary(k => k, k => new[] { Message(k) });
    }

    public static string Message(string path)
    {
        var participant = Participant().Match(path);
        var field = path.Split('.', StringSplitOptions.RemoveEmptyEntries).LastOrDefault() ?? "";
        field = Index().Replace(field, "");
        var who = participant.Success && int.TryParse(participant.Groups[1].Value, out var i) ? $" của hành khách thứ {i + 1}" : "";
        return field.ToLowerInvariant() switch
        {
            "dateofbirth" => $"Ngày sinh{who} không hợp lệ. Vui lòng nhập ngày có thật theo dạng YYYY-MM-DD.",
            "startdate" => "Ngày khởi hành không hợp lệ.",
            _ => who.Length > 0 ? $"Thông tin{who} không hợp lệ." : "Dữ liệu gửi lên không hợp lệ.",
        };
    }

    [GeneratedRegex(@"participants\[(\d+)\]", RegexOptions.IgnoreCase)]
    private static partial Regex Participant();
    [GeneratedRegex(@"\[\d+\]$")]
    private static partial Regex Index();
}
