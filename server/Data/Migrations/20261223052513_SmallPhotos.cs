using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SmaRetail.Data.Migrations
{
    /// <inheritdoc />
    public partial class SmallPhotos : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // The pictures were kept as text ("data:image/jpeg;base64,..."), which takes 2.7 times the room. SQL Server reads such text through its XML type.
            migrationBuilder.AddColumn<byte[]>(name: "Bytes", table: "Photos", type: "varbinary(max)", nullable: true);
            migrationBuilder.Sql("""
                EXEC(N'UPDATE p SET Bytes = CAST(N'''' AS xml).value(''xs:base64Binary(sql:column("t.Text"))'', ''varbinary(max)'')
                FROM Photos p CROSS APPLY (SELECT SUBSTRING(p.Data, CHARINDEX('','', p.Data) + 1, LEN(p.Data)) AS Text) t');
                """);
            migrationBuilder.DropColumn(name: "Data", table: "Photos");
            migrationBuilder.RenameColumn(name: "Bytes", table: "Photos", newName: "Data");
            migrationBuilder.AlterColumn<byte[]>(name: "Data", table: "Photos", type: "varbinary(max)", nullable: false, oldClrType: typeof(byte[]), oldType: "varbinary(max)", oldNullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(name: "Text", table: "Photos", type: "nvarchar(max)", nullable: false, defaultValue: "");
            migrationBuilder.Sql("""
                EXEC(N'UPDATE Photos SET Text = N''data:image/'' + CASE SUBSTRING(Data, 1, 1) WHEN 0x89 THEN N''png'' WHEN 0x52 THEN N''webp'' ELSE N''jpeg'' END
                    + N'';base64,'' + CAST(N'''' AS xml).value(''xs:base64Binary(sql:column("Photos.Data"))'', ''nvarchar(max)'')');
                """);
            migrationBuilder.DropColumn(name: "Data", table: "Photos");
            migrationBuilder.RenameColumn(name: "Text", table: "Photos", newName: "Data");
        }
    }
}
