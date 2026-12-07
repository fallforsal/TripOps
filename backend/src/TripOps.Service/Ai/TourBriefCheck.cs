using System.Text.RegularExpressions;
using TripOps.Service.Tours;

namespace TripOps.Service.Ai;

/// <summary>
/// Kiểm tra bằng code khung tour AI soạn có đúng "Mô tả thêm" của Agency không:
/// mỗi mục "Bắt buộc có" phải xuất hiện trong lịch trình, mục "Tránh" không được xuất hiện.
/// So khớp không dấu, không phân biệt hoa thường ("Ga Đà Lạt" khớp "Tham quan ga Đà Lạt cổ").
/// </summary>
public static partial class TourBriefCheck
{
    public const string MustHaveLabel = "Bắt buộc có";
    public const string AvoidLabel = "Tránh";

    public sealed record Result(IReadOnlyList<string> Missing, IReadOnlyList<string> Forbidden)
    {
        public bool Ok => Missing.Count == 0 && Forbidden.Count == 0;
    }

    /// <summary>Các mục của một dòng "Nhãn: a, b, c" trong mô tả.</summary>
    public static IReadOnlyList<string> Items(string? brief, string label)
    {
        foreach (var raw in (brief ?? "").Split('\n'))
        {
            var line = raw.Trim();
            var colon = line.IndexOf(':');
            if (colon <= 0 || !string.Equals(line[..colon].Trim(), label, StringComparison.OrdinalIgnoreCase)) continue;
            return line[(colon + 1)..].Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(item => item.Length is >= 2 and <= 80).Distinct(StringComparer.OrdinalIgnoreCase).Take(10).ToArray();
        }
        return FreeText(brief ?? "", label == MustHaveLabel ? MustPattern() : label == AvoidLabel ? AvoidPattern() : null);
    }

    /// <summary>
    /// Mô tả gõ tự do: "phải đi Ga Đà Lạt và chợ đêm, tránh leo dốc" → bắt buộc [Ga Đà Lạt, chợ đêm], tránh [leo dốc].
    /// Mỗi cụm dừng ở dấu phẩy, chấm, chấm phẩy hoặc xuống dòng; "và" tách nhiều mục.
    /// </summary>
    private static IReadOnlyList<string> FreeText(string text, Regex? pattern) => pattern is null ? [] :
        pattern.Matches(text).SelectMany(m => Regex.Split(m.Groups[1].Value, @"\s+và\s+", RegexOptions.IgnoreCase))
            .SelectMany(item => Regex.Split(item, @"(?<!^)(?=\b(?:nhà\s+thờ|cây\s+thông|thung\s+lũng|quảng\s+trường|vườn\s+hoa|bãi\s+biển|hồ|ga|chợ|thác|đồi)\b)", RegexOptions.IgnoreCase))
            .Select(item => item.Trim()).Where(item => item.Length is >= 2 and <= 80)
            .Distinct(StringComparer.OrdinalIgnoreCase).Take(10).ToArray();

    [GeneratedRegex(@"(?:phải\s+(?:đi|có|ghé|tham quan)|muốn\s+(?:đi|ghé|tham\s+quan)|bắt\s+buộc(?:\s+có)?|nhất\s+định\s+(?:đi|có))\s+([^,.;\n]+)", RegexOptions.IgnoreCase)]
    private static partial Regex MustPattern();
    [GeneratedRegex(@"(?:tránh|không\s+(?:đi|muốn|có))\s+([^,.;\n]+)", RegexOptions.IgnoreCase)]
    private static partial Regex AvoidPattern();

    /// <summary>Toàn bộ chữ của lịch trình (tên tour, điểm nổi bật, tiêu đề, mô tả ngày, hoạt động) đã bỏ dấu.</summary>
    public static string ItineraryText(TourConfiguration tour)
    {
        var parts = new List<string?> { tour.Name, tour.Highlights };
        foreach (var day in tour.Timelines ?? [])
        {
            parts.Add(day.Title); parts.Add(day.Description);
            foreach (var a in day.Activities ?? []) { parts.Add(a.Name); parts.Add(a.Description); }
            foreach (var e in day.ScheduleEvents ?? []) parts.Add(e.Text);
        }
        return " " + GuestAssistantKnowledge.Fold(string.Join(" | ", parts.Where(p => !string.IsNullOrWhiteSpace(p)))) + " ";
    }

    public static Result Check(string? brief, TourConfiguration tour)
    {
        var text = ItineraryText(tour);
        bool Has(string item)
        {
            var key = GuestAssistantKnowledge.Fold(item);
            // "hoạt động leo dốc" → còn so cả "leo dốc" vì AI hiếm khi viết nguyên cụm "hoạt động ...".
            var core = key.StartsWith("hoat dong ", StringComparison.Ordinal) ? key["hoat dong ".Length..] : key;
            return key.Length > 0 && (text.Contains(" " + key + " ", StringComparison.Ordinal) || text.Contains(" " + core + " ", StringComparison.Ordinal));
        }
        return new(Items(brief, MustHaveLabel).Where(i => !Has(i)).ToArray(), Items(brief, AvoidLabel).Where(Has).ToArray());
    }

    /// <summary>Lời nhắc gửi lại AI khi bản soạn chưa đạt.</summary>
    public static string Feedback(Result result)
    {
        var lines = new List<string> { "Bản vừa rồi CHƯA ĐẠT yêu cầu của Agency:" };
        if (result.Missing.Count > 0) lines.Add("- Thiếu (mỗi mục phải là một hoạt động trong lịch trình): " + string.Join(", ", result.Missing));
        if (result.Forbidden.Count > 0) lines.Add("- Phải bỏ hoàn toàn khỏi lịch trình: " + string.Join(", ", result.Forbidden));
        lines.Add("Giữ nguyên các yêu cầu khác, sửa lại và trả về TOÀN BỘ đối tượng JSON theo đúng cấu trúc.");
        return string.Join('\n', lines);
    }
}
