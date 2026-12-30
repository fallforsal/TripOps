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
            e.Property(x => x.Revision).HasColumnName("revision").HasDefaultValue(1).IsConcurrencyToken();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            e.HasIndex(x => new { x.TourDesignRequestId, x.AgencyId }).IsUnique();
            e.HasIndex(x => new { x.AgencyId, x.Status });
            e.HasOne(x => x.TourDesignRequest).WithMany().HasForeignKey(x => x.TourDesignRequestId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Agency).WithMany().HasForeignKey(x => x.AgencyId).OnDelete(DeleteBehavior.Restrict);
        });

        model.Entity<TourRequestOfferAgency>(e =>
        {
            e.ToTable("tour_request_offer_agencies", t =>
                t.HasCheckConstraint("CK_tour_request_offer_agencies_status", "[status] IN ('pending', 'accepted', 'rejected', 'excluded')"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id").UseIdentityColumn();
            e.Property(x => x.TourRequestOfferId).HasColumnName("tour_request_offer_id");
            e.Property(x => x.VersionNumber).HasColumnName("version_number").HasDefaultValue(1);
            e.Property(x => x.AgencyId).HasColumnName("agency_id").HasMaxLength(36).IsRequired();
            e.Property(x => x.IsHost).HasColumnName("is_host");
            e.Property(x => x.Status).HasColumnName("status").HasColumnType("varchar(20)").HasDefaultValue("pending").IsConcurrencyToken().IsRequired();
            e.Property(x => x.StageArea).HasColumnName("stage_area").HasMaxLength(255).IsRequired();
            e.Property(x => x.SuggestedBudget).HasColumnName("suggested_budget").HasPrecision(12, 2);
            e.Property(x => x.CommunicationNotes).HasColumnName("communication_notes").HasColumnType("nvarchar(max)");
            e.Property(x => x.AssignedAt).HasColumnName("assigned_at");
            e.Property(x => x.RespondedAt).HasColumnName("responded_at");
            e.HasIndex(x => new { x.TourRequestOfferId, x.VersionNumber, x.AgencyId }).IsUnique();
            e.HasIndex(x => new { x.AgencyId, x.Status });
            e.HasOne(x => x.TourRequestOffer).WithMany().HasForeignKey(x => x.TourRequestOfferId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Agency).WithMany().HasForeignKey(x => x.AgencyId).OnDelete(DeleteBehavior.Restrict);
        });
    }
}
