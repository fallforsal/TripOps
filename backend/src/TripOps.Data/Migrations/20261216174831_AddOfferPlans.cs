using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TripOps.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddOfferPlans : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_tour_request_offers_status",
                table: "tour_request_offers");

            migrationBuilder.AddColumn<string>(
                name: "plan_json",
                table: "tour_request_offers",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "sent_at",
                table: "tour_request_offers",
                type: "datetime2",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "CK_tour_request_offers_status",
                table: "tour_request_offers",
                sql: "[status] IN ('active', 'skipped', 'selected', 'declined', 'expired', 'cancelled')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_tour_request_offers_status",
                table: "tour_request_offers");

            migrationBuilder.DropColumn(
                name: "plan_json",
                table: "tour_request_offers");

            migrationBuilder.DropColumn(
                name: "sent_at",
                table: "tour_request_offers");

            migrationBuilder.AddCheckConstraint(
                name: "CK_tour_request_offers_status",
                table: "tour_request_offers",
                sql: "[status] IN ('active', 'selected', 'declined', 'expired', 'cancelled')");
        }
    }
}
