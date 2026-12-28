using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NextAurora.Orders.Data.Migrations
{
    /// <summary>
    /// What the API may do in this module: read orders, place one, and mark one as cancelled. It can never delete an
    /// order or change what was ordered.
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
                GRANT USAGE ON SCHEMA orders TO nextaurora_api;
                GRANT SELECT, INSERT ON orders."Orders", orders."OrderLines" TO nextaurora_api;
                GRANT UPDATE ("CancelledAt") ON orders."Orders" TO nextaurora_api;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // The role stays: the other module may use it.
            migrationBuilder.Sql("""
                REVOKE ALL ON orders."Orders", orders."OrderLines" FROM nextaurora_api;
                REVOKE USAGE ON SCHEMA orders FROM nextaurora_api;
                """);
        }
    }
}
