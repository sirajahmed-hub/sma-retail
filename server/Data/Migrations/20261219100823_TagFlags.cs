using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SmaRetail.Data.Migrations
{
    /// <inheritdoc />
    public partial class TagFlags : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateOnly>(
                name: "Expires",
                table: "RfidTags",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PickedAt",
                table: "RfidTags",
                type: "datetime2",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "Siren",
                table: "RfidReaders",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "Flag",
                table: "RfidTags",
                type: "int",
                nullable: true,
                computedColumnSql: "CASE WHEN [Status] = 'sold' THEN 2 WHEN [Status] IN ('in-stock', 'missing') AND [PickedAt] IS NOT NULL THEN 0 WHEN [Status] = 'in-stock' THEN 1 END",
                stored: true);

            // Pieces the system numbered itself and nobody has read yet can stand in for one another, so each gets the date of a batch that is in stock.
            migrationBuilder.Sql("""
                UPDATE t SET Expires = b.Expires
                FROM (SELECT Expires, StoreId, VariantId, ROW_NUMBER() OVER (PARTITION BY StoreId, VariantId ORDER BY Epc) AS No
                      FROM RfidTags WHERE Status = 'in-stock' AND Made = 1 AND LastSeenAt IS NULL AND Serial = '') t
                JOIN (SELECT StoreId, VariantId, Expires, Remaining / 1000 AS N, SUM(Remaining / 1000) OVER (PARTITION BY StoreId, VariantId ORDER BY Expires, Id ROWS UNBOUNDED PRECEDING) AS UpTo
                      FROM Batches WHERE Remaining > 0) b
                  ON b.StoreId = t.StoreId AND b.VariantId = t.VariantId AND t.No > b.UpTo - b.N AND t.No <= b.UpTo;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Flag",
                table: "RfidTags");

            migrationBuilder.DropColumn(
                name: "Expires",
                table: "RfidTags");

            migrationBuilder.DropColumn(
                name: "PickedAt",
                table: "RfidTags");

            migrationBuilder.DropColumn(
                name: "Siren",
                table: "RfidReaders");
        }
    }
}
