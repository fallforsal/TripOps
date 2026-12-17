using Microsoft.EntityFrameworkCore;
using TripOps.Data.Entities;

namespace TripOps.Data;

public static class TourRequestOfferConfiguration
{
    public static void ConfigureTourRequestOffers(this ModelBuilder model)
    {
        model.Entity<TourRequestOffer>(e =>
        {
            e.ToTable("tour_request_offers", t =>
                t.HasCheckConstraint("CK_tour_request_offers_status", "[status] IN ('active', 'skipped', 'selected', 'declined', 'expired', 'cancelled')"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.TourDesignRequestId).HasColumnName("tour_design_request_id");
            e.Property(x => x.AgencyId).HasColumnName("agency_id").HasMaxLength(36).IsRequired();
            e.Property(x => x.PricePerGuest).HasColumnName("price_per_guest").HasColumnType("decimal(12, 2)");
            e.Property(x => x.Note).HasColumnName("note").HasMaxLength(2000);
            e.Property(x => x.QuotedAt).HasColumnName("quoted_at");
            e.Property(x => x.PlanJson).HasColumnName("plan_json").HasColumnType("nvarchar(max)");
            e.Property(x => x.SentAt).HasColumnName("sent_at");
            e.Property(x => x.Status).HasColumnName("status").HasColumnType("varchar(20)").HasDefaultValue("active").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            e.HasIndex(x => new { x.TourDesignRequestId, x.AgencyId }).IsUnique();
            e.HasIndex(x => new { x.AgencyId, x.Status });
            e.HasOne(x => x.TourDesignRequest).WithMany().HasForeignKey(x => x.TourDesignRequestId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Agency).WithMany().HasForeignKey(x => x.AgencyId).OnDelete(DeleteBehavior.Restrict);
        });
    }
}
