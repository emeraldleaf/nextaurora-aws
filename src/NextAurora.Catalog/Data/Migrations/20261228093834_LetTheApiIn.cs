using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NextAurora.Catalog.Data.Migrations
{
    /// <summary>
    /// What the API may do in this module: read the catalog, and change the stock. A new table needs its own line
    /// here in a new migration. The tests sign in as this user, so a missing one fails them.
    /// </summary>
    public partial class LetTheApiIn : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Roles belong to the server and not to one database, so it may be there already. It has no password
            // until MigrateFunction sets one. Both modules do this, so neither depends on the other running first.
            migrationBuilder.Sql("""
                DO $$ BEGIN
                    CREATE ROLE nextaurora_api LOGIN;
                EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
                END $$;
                """);

            migrationBuilder.Sql("""
                GRANT USAGE ON SCHEMA catalog TO nextaurora_api;
                GRANT SELECT ON catalog."Categories", catalog."Products" TO nextaurora_api;
                GRANT UPDATE ("StockQuantity", "IsAvailable", "UpdatedAt") ON catalog."Products" TO nextaurora_api;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // The role stays: the other module may use it.
            migrationBuilder.Sql("""
                REVOKE ALL ON catalog."Categories", catalog."Products" FROM nextaurora_api;
                REVOKE USAGE ON SCHEMA catalog FROM nextaurora_api;
                """);
        }
    }
}
