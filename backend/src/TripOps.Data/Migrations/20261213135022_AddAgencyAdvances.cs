using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TripOps.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddAgencyAdvances : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<decimal>(
                name: "debt_deducted",
                table: "booking_agencies",
                type: "decimal(12,2)",
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.CreateTable(
                name: "agency_advances",
                columns: table => new
                {
                    id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    booking_agency_id = table.Column<int>(type: "int", nullable: false),
                    booking_id = table.Column<int>(type: "int", nullable: false),
                    agency_id = table.Column<string>(type: "nvarchar(36)", maxLength: 36, nullable: false),
                    stage = table.Column<int>(type: "int", nullable: false),
                    amount = table.Column<decimal>(type: "decimal(12,2)", nullable: false),
                    status = table.Column<string>(type: "nvarchar(30)", maxLength: 30, nullable: false),
                    method = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    reference = table.Column<string>(type: "nvarchar(60)", maxLength: 60, nullable: false),
                    gateway_id = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: true),
                    bank_reference_code = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: true),
                    bank_name = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: true),
                    account_number = table.Column<string>(type: "nvarchar(50)", maxLength: 50, nullable: true),
                    account_holder = table.Column<string>(type: "nvarchar(150)", maxLength: 150, nullable: true),
                    transferred_at = table.Column<DateTime>(type: "datetime2", nullable: true),
                    note = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: true),
                    created_by = table.Column<string>(type: "nvarchar(36)", maxLength: 36, nullable: true),
                    created_at = table.Column<DateTime>(type: "datetime2", nullable: false),
                    updated_at = table.Column<DateTime>(type: "datetime2", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_agency_advances", x => x.id);
                    table.ForeignKey(
                        name: "FK_agency_advances_booking_agencies_booking_agency_id",
                        column: x => x.booking_agency_id,
                        principalTable: "booking_agencies",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_agency_advances_booking_agency_id_status",
                table: "agency_advances",
                columns: new[] { "booking_agency_id", "status" });

            migrationBuilder.CreateIndex(
                name: "IX_agency_advances_reference",
                table: "agency_advances",
                column: "reference",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "agency_advances");

            migrationBuilder.DropColumn(
                name: "debt_deducted",
                table: "booking_agencies");
        }
    }
}
