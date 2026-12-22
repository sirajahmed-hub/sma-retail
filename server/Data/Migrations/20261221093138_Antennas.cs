using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SmaRetail.Data.Migrations
{
    /// <inheritdoc />
    public partial class Antennas : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Model",
                table: "RfidReaders",
                type: "nvarchar(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<int>(
                name: "Antenna",
                table: "RfidAlerts",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateTable(
                name: "RfidAntennas",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ReaderId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Number = table.Column<int>(type: "int", nullable: false),
                    Purpose = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                    TillId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    Power = table.Column<int>(type: "int", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RfidAntennas", x => x.Id);
                    table.ForeignKey(
                        name: "FK_RfidAntennas_RfidReaders_ReaderId",
                        column: x => x.ReaderId,
                        principalTable: "RfidReaders",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_RfidAntennas_ReaderId_Number",
                table: "RfidAntennas",
                columns: new[] { "ReaderId", "Number" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_RfidAntennas_TillId",
                table: "RfidAntennas",
                column: "TillId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "RfidAntennas");

            migrationBuilder.DropColumn(
                name: "Model",
                table: "RfidReaders");

            migrationBuilder.DropColumn(
                name: "Antenna",
                table: "RfidAlerts");
        }
    }
}
