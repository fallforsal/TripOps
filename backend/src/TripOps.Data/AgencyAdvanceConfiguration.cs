using Microsoft.EntityFrameworkCore;
using TripOps.Data.Entities;

namespace TripOps.Data;

public static class AgencyAdvanceConfiguration
{
    public static void ConfigureAgencyAdvances(this ModelBuilder model)
    {
        model.Entity<BookingAgency>().Property(x => x.DebtDeducted).HasColumnName("debt_deducted")
            .HasColumnType("decimal(12, 2)").HasDefaultValue(0m).IsRequired();
        model.Entity<AgencyAdvance>(e =>
        {
            e.ToTable("agency_advances");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BookingAgencyId).HasColumnName("booking_agency_id");
            e.Property(x => x.BookingId).HasColumnName("booking_id");
            e.Property(x => x.AgencyId).HasColumnName("agency_id").HasMaxLength(36).IsRequired();
            e.Property(x => x.Stage).HasColumnName("stage");
            e.Property(x => x.Amount).HasColumnName("amount").HasColumnType("decimal(12, 2)");
            e.Property(x => x.Status).HasColumnName("status").HasConversion<string>().HasMaxLength(30);
            e.Property(x => x.Method).HasColumnName("method").HasMaxLength(20).IsRequired();
            e.Property(x => x.Reference).HasColumnName("reference").HasMaxLength(60).IsRequired();
            e.Property(x => x.GatewayId).HasColumnName("gateway_id").HasMaxLength(100);
            e.Property(x => x.BankReferenceCode).HasColumnName("bank_reference_code").HasMaxLength(100);
            e.Property(x => x.BankName).HasColumnName("bank_name").HasMaxLength(100);
            e.Property(x => x.AccountNumber).HasColumnName("account_number").HasMaxLength(50);
            e.Property(x => x.AccountHolder).HasColumnName("account_holder").HasMaxLength(150);
            e.Property(x => x.TransferredAt).HasColumnName("transferred_at");
            e.Property(x => x.Note).HasColumnName("note").HasMaxLength(500);
            e.Property(x => x.CreatedBy).HasColumnName("created_by").HasMaxLength(36);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            e.HasIndex(x => x.Reference).IsUnique();
            e.HasIndex(x => new { x.BookingAgencyId, x.Status });
            e.HasOne(x => x.BookingAgency).WithMany(x => x.Advances).HasForeignKey(x => x.BookingAgencyId).OnDelete(DeleteBehavior.Restrict);
        });
        model.Entity<BusinessProfile>(e =>
        {
            e.Property(x => x.DepositRequired).HasColumnName("deposit_required").HasColumnType("decimal(12, 2)").HasDefaultValue(0m).IsRequired();
            e.Property(x => x.DepositBalance).HasColumnName("deposit_balance").HasColumnType("decimal(12, 2)").HasDefaultValue(0m).IsRequired();
        });
        model.Entity<AgencyDepositTransaction>(e =>
        {
            e.ToTable("agency_deposit_transactions", t =>
            {
                t.HasCheckConstraint("CK_agency_deposit_transactions_kind", "[kind] IN ('topup','seize','refund')");
                t.HasCheckConstraint("CK_agency_deposit_transactions_status", "[status] IN ('pending','paid','cancelled','expired')");
                t.HasCheckConstraint("CK_agency_deposit_transactions_amount", "[amount] > 0");
            });
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.AgencyId).HasColumnName("agency_id").HasMaxLength(36).IsRequired();
            e.Property(x => x.Kind).HasColumnName("kind").HasMaxLength(20).IsRequired();
            e.Property(x => x.Amount).HasColumnName("amount").HasColumnType("decimal(12, 2)");
            e.Property(x => x.Status).HasColumnName("status").HasMaxLength(20).IsRequired();
            e.Property(x => x.Method).HasColumnName("method").HasMaxLength(20).IsRequired();
            e.Property(x => x.OrderCode).HasColumnName("order_code");
            e.Property(x => x.CheckoutUrl).HasColumnName("checkout_url").HasMaxLength(500);
            e.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            e.Property(x => x.BankReferenceCode).HasColumnName("bank_reference_code").HasMaxLength(100);
            e.Property(x => x.RepaymentId).HasColumnName("repayment_id");
            e.Property(x => x.Note).HasColumnName("note").HasMaxLength(500);
            e.Property(x => x.CreatedBy).HasColumnName("created_by").HasMaxLength(36);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.CompletedAt).HasColumnName("completed_at");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            e.HasIndex(x => x.OrderCode).IsUnique().HasFilter("[order_code] IS NOT NULL");
            e.HasIndex(x => new { x.AgencyId, x.Status });
            e.HasOne<User>().WithMany().HasForeignKey(x => x.AgencyId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<AgencyRepayment>().WithMany().HasForeignKey(x => x.RepaymentId).OnDelete(DeleteBehavior.Restrict);
        });
        model.Entity<AgencyRepayment>(e =>
        {
            e.ToTable("agency_repayments", t =>
            {
                t.HasCheckConstraint("CK_agency_repayments_kind", "[kind] IN ('customer_cancel','agency_cancel')");
                t.HasCheckConstraint("CK_agency_repayments_status", "[status] IN ('pending','paid','expired','withdrawn','overdue','defaulted')");
                t.HasCheckConstraint("CK_agency_repayments_amount", "[amount] > 0");
            });
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BookingAgencyId).HasColumnName("booking_agency_id");
            e.Property(x => x.BookingId).HasColumnName("booking_id");
            e.Property(x => x.AgencyId).HasColumnName("agency_id").HasMaxLength(36).IsRequired();
            e.Property(x => x.Kind).HasColumnName("kind").HasMaxLength(20).IsRequired();
            e.Property(x => x.Amount).HasColumnName("amount").HasColumnType("decimal(12, 2)");
            e.Property(x => x.Status).HasColumnName("status").HasMaxLength(20).IsRequired();
            e.Property(x => x.DueAt).HasColumnName("due_at");
            e.Property(x => x.CancelReason).HasColumnName("cancel_reason").HasMaxLength(1000);
            e.Property(x => x.OrderCode).HasColumnName("order_code");
            e.Property(x => x.CheckoutUrl).HasColumnName("checkout_url").HasMaxLength(500);
            e.Property(x => x.LinkExpiresAt).HasColumnName("link_expires_at");
            e.Property(x => x.PaidMethod).HasColumnName("paid_method").HasMaxLength(20);
            e.Property(x => x.BankReferenceCode).HasColumnName("bank_reference_code").HasMaxLength(100);
            e.Property(x => x.PaidAt).HasColumnName("paid_at");
            e.Property(x => x.RemindersSent).HasColumnName("reminders_sent").HasDefaultValue(0);
            e.Property(x => x.Note).HasColumnName("note").HasMaxLength(500);
            e.Property(x => x.ResolvedBy).HasColumnName("resolved_by").HasMaxLength(36);
            e.Property(x => x.ResolvedAt).HasColumnName("resolved_at");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            e.HasIndex(x => x.OrderCode).IsUnique().HasFilter("[order_code] IS NOT NULL");
            e.HasIndex(x => new { x.AgencyId, x.Status });
            e.HasIndex(x => new { x.BookingAgencyId, x.Status });
            e.HasOne(x => x.BookingAgency).WithMany(x => x.Repayments).HasForeignKey(x => x.BookingAgencyId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.AgencyId).OnDelete(DeleteBehavior.Restrict);
        });
    }
}
