using MailKit.Security;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using MimeKit;
using MimeKit.Text;

namespace TripOps.Service.Notifications;

/// <summary>
/// Cấu hình SMTP gửi email (OTP ký hợp đồng...). Mật khẩu đặt bằng user-secrets/biến môi trường (Smtp:Password), không ghi vào Git.
/// Ví dụ: Host mail.tripops.online hoặc smtp.gmail.com, Port 587 (STARTTLS) hoặc 465 (SSL), EnableSsl true.
/// </summary>
public sealed class SmtpOptions
{
    public string Host { get; init; } = string.Empty;
    public int Port { get; init; } = 587;
    public bool EnableSsl { get; init; } = true;
    public string UserName { get; init; } = string.Empty;
    public string Password { get; init; } = string.Empty;
    public string FromAddress { get; init; } = string.Empty;
    public string FromName { get; init; } = "TripOps";

    public bool IsConfigured => !string.IsNullOrWhiteSpace(Host) && !string.IsNullOrWhiteSpace(FromAddress);

    public static SmtpOptions From(IConfiguration configuration)
    {
        var section = configuration.GetSection("Smtp");
        return new SmtpOptions
        {
            Host = section["Host"]?.Trim() ?? string.Empty,
            Port = section.GetValue<int?>("Port") ?? 587,
            EnableSsl = section.GetValue<bool?>("EnableSsl") ?? true,
            UserName = section["UserName"]?.Trim() ?? string.Empty,
            Password = section["Password"] ?? string.Empty,
            FromAddress = section["FromAddress"]?.Trim() ?? string.Empty,
            FromName = string.IsNullOrWhiteSpace(section["FromName"]) ? "TripOps" : section["FromName"]!.Trim()
        };
    }
}

/// <summary>
/// Gửi email qua SMTP bằng MailKit. Không dùng System.Net.Mail.SmtpClient vì lớp đó chỉ đăng nhập bằng
/// AUTH LOGIN/NTLM, máy chủ chỉ hỗ trợ AUTH PLAIN (như OxMail) sẽ trả "5.7.0 Authentication required".
/// Lỗi gửi được bọc thành System.Net.Mail.SmtpException để nơi gọi xử lý như cũ. Lớp ảo để test thay bằng bản giả.
/// </summary>
public class EmailSender(SmtpOptions options, ILogger<EmailSender> logger)
{
    public virtual bool IsConfigured => options.IsConfigured;

    public virtual async Task Send(string to, string subject, string htmlBody, CancellationToken ct)
    {
        if (!options.IsConfigured) throw new InvalidOperationException("Chưa cấu hình SMTP.");
        using var message = new MimeMessage();
        message.From.Add(new MailboxAddress(options.FromName, options.FromAddress));
        message.To.Add(MailboxAddress.Parse(to));
        message.Subject = subject;
        message.Body = new TextPart(TextFormat.Html) { Text = htmlBody };

        var security = !options.EnableSsl
            ? SecureSocketOptions.None
            : options.Port == 465 ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTls;
        using var client = new MailKit.Net.Smtp.SmtpClient { Timeout = 30_000 };
        try
        {
            await client.ConnectAsync(options.Host, options.Port, security, ct);
            if (!string.IsNullOrEmpty(options.UserName))
                await client.AuthenticateAsync(options.UserName, options.Password, ct);
            await client.SendAsync(message, ct);
            await client.DisconnectAsync(true, ct);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            logger.LogWarning(exception, "Sending email failed");
            throw new System.Net.Mail.SmtpException("Không gửi được email.", exception);
        }
    }
}
