using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TripOps.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddAgencyLiabilities : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<decimal>(
                name: "deposit_balance",
                table: "business_profiles",
                type: "decimal(12,2)",
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<decimal>(
                name: "deposit_required",
                table: "business_profiles",
                type: "decimal(12,2)",
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.CreateTable(
                name: "agency_repayments",
                columns: table => new
                {
                    id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    booking_agency_id = table.Column<int>(type: "int", nullable: false),
                    booking_id = table.Column<int>(type: "int", nullable: false),
                    agency_id = table.Column<string>(type: "nvarchar(36)", maxLength: 36, nullable: false),
                    kind = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    amount = table.Column<decimal>(type: "decimal(12,2)", nullable: false),
                    status = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    due_at = table.Column<DateTime>(type: "datetime2", nullable: false),
                    cancel_reason = table.Column<string>(type: "nvarchar(1000)", maxLength: 1000, nullable: true),
                    order_code = table.Column<long>(type: "bigint", nullable: true),
                    checkout_url = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: true),
                    link_expires_at = table.Column<DateTime>(type: "datetime2", nullable: true),
                    paid_method = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: true),
                    bank_reference_code = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: true),
                    paid_at = table.Column<DateTime>(type: "datetime2", nullable: true),
                    reminders_sent = table.Column<int>(type: "int", nullable: false, defaultValue: 0),
                    note = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: true),
                    resolved_by = table.Column<string>(type: "nvarchar(36)", maxLength: 36, nullable: true),
                    resolved_at = table.Column<DateTime>(type: "datetime2", nullable: true),
                    created_at = table.Column<DateTime>(type: "datetime2", nullable: false),
                    updated_at = table.Column<DateTime>(type: "datetime2", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_agency_repayments", x => x.id);
                    table.CheckConstraint("CK_agency_repayments_amount", "[amount] > 0");
                    table.CheckConstraint("CK_agency_repayments_kind", "[kind] IN ('customer_cancel','agency_cancel')");
                    table.CheckConstraint("CK_agency_repayments_status", "[status] IN ('pending','paid','expired','withdrawn','overdue','defaulted')");
                    table.ForeignKey(
                        name: "FK_agency_repayments_booking_agencies_booking_agency_id",
                        column: x => x.booking_agency_id,
                        principalTable: "booking_agencies",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_agency_repayments_users_agency_id",
                        column: x => x.agency_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "agency_deposit_transactions",
                columns: table => new
                {
                    id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    agency_id = table.Column<string>(type: "nvarchar(36)", maxLength: 36, nullable: false),
                    kind = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    amount = table.Column<decimal>(type: "decimal(12,2)", nullable: false),
                    status = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    method = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    order_code = table.Column<long>(type: "bigint", nullable: true),
                    checkout_url = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: true),
                    expires_at = table.Column<DateTime>(type: "datetime2", nullable: true),
                    bank_reference_code = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: true),
                    repayment_id = table.Column<int>(type: "int", nullable: true),
                    note = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: true),
                    created_by = table.Column<string>(type: "nvarchar(36)", maxLength: 36, nullable: true),
                    created_at = table.Column<DateTime>(type: "datetime2", nullable: false),
                    completed_at = table.Column<DateTime>(type: "datetime2", nullable: true),
                    updated_at = table.Column<DateTime>(type: "datetime2", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_agency_deposit_transactions", x => x.id);
                    table.CheckConstraint("CK_agency_deposit_transactions_amount", "[amount] > 0");
                    table.CheckConstraint("CK_agency_deposit_transactions_kind", "[kind] IN ('topup','seize','refund')");
                    table.CheckConstraint("CK_agency_deposit_transactions_status", "[status] IN ('pending','paid','cancelled','expired')");
                    table.ForeignKey(
                        name: "FK_agency_deposit_transactions_agency_repayments_repayment_id",
                        column: x => x.repayment_id,
                        principalTable: "agency_repayments",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_agency_deposit_transactions_users_agency_id",
                        column: x => x.agency_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_agency_deposit_transactions_agency_id_status",
                table: "agency_deposit_transactions",
                columns: new[] { "agency_id", "status" });

            migrationBuilder.CreateIndex(
                name: "IX_agency_deposit_transactions_order_code",
                table: "agency_deposit_transactions",
                column: "order_code",
                unique: true,
                filter: "[order_code] IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_agency_deposit_transactions_repayment_id",
                table: "agency_deposit_transactions",
                column: "repayment_id");

            migrationBuilder.CreateIndex(
                name: "IX_agency_repayments_agency_id_status",
                table: "agency_repayments",
                columns: new[] { "agency_id", "status" });

            migrationBuilder.CreateIndex(
                name: "IX_agency_repayments_booking_agency_id_status",
                table: "agency_repayments",
                columns: new[] { "booking_agency_id", "status" });

            migrationBuilder.CreateIndex(
                name: "IX_agency_repayments_order_code",
                table: "agency_repayments",
                column: "order_code",
                unique: true,
                filter: "[order_code] IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "agency_deposit_transactions");

            migrationBuilder.DropTable(
                name: "agency_repayments");

            migrationBuilder.DropColumn(
                name: "deposit_balance",
                table: "business_profiles");

            migrationBuilder.DropColumn(
                name: "deposit_required",
                table: "business_profiles");
        }
    }
}
