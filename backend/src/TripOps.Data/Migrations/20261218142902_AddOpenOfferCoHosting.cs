using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TripOps.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddOpenOfferCoHosting : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "revision",
                table: "tour_request_offers",
                type: "int",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.CreateTable(
                name: "tour_request_offer_agencies",
                columns: table => new
                {
                    id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    tour_request_offer_id = table.Column<int>(type: "int", nullable: false),
                    version_number = table.Column<int>(type: "int", nullable: false, defaultValue: 1),
                    agency_id = table.Column<string>(type: "nvarchar(36)", maxLength: 36, nullable: false),
                    is_host = table.Column<bool>(type: "bit", nullable: false),
                    status = table.Column<string>(type: "varchar(20)", nullable: false, defaultValue: "pending"),
                    stage_area = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false),
                    suggested_budget = table.Column<decimal>(type: "decimal(12,2)", precision: 12, scale: 2, nullable: true),
                    communication_notes = table.Column<string>(type: "nvarchar(max)", nullable: true),
                    assigned_at = table.Column<DateTime>(type: "datetime2", nullable: false),
                    responded_at = table.Column<DateTime>(type: "datetime2", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_tour_request_offer_agencies", x => x.id);
                    table.CheckConstraint("CK_tour_request_offer_agencies_status", "[status] IN ('pending', 'accepted', 'rejected', 'excluded')");
                    table.ForeignKey(
                        name: "FK_tour_request_offer_agencies_tour_request_offers_tour_request_offer_id",
                        column: x => x.tour_request_offer_id,
                        principalTable: "tour_request_offers",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_tour_request_offer_agencies_users_agency_id",
                        column: x => x.agency_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_tour_request_offer_agencies_agency_id_status",
                table: "tour_request_offer_agencies",
                columns: new[] { "agency_id", "status" });

            migrationBuilder.CreateIndex(
                name: "IX_tour_request_offer_agencies_tour_request_offer_id_version_number_agency_id",
                table: "tour_request_offer_agencies",
                columns: new[] { "tour_request_offer_id", "version_number", "agency_id" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "tour_request_offer_agencies");

            migrationBuilder.DropColumn(
                name: "revision",
                table: "tour_request_offers");
        }
    }
}
