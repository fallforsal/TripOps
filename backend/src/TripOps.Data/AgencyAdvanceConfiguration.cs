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
    }
}
