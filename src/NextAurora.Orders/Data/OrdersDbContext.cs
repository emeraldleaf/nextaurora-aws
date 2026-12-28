using Microsoft.EntityFrameworkCore;
using NextAurora.Orders.Domain;
using Npgsql;

namespace NextAurora.Orders.Data;

/// <summary>Orders' tables, in their own PostgreSQL schema next to Catalog's.</summary>
internal sealed class OrdersDbContext(DbContextOptions<OrdersDbContext> options) : DbContext(options)
{
    public const string Schema = "orders";

    public DbSet<Order> Orders => Set<Order>();

    public static void Configure(DbContextOptionsBuilder options, NpgsqlDataSource database) =>
        options.UseNpgsql(database, npgsql => npgsql
            .MigrationsHistoryTable("__EFMigrationsHistory", Schema)
            // The same second try as Catalog's, for the same reasons.
            .EnableRetryOnFailure(2, TimeSpan.FromSeconds(1), [PostgresErrorCodes.InvalidPassword]));

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(Schema);

        modelBuilder.Entity<Order>(entity =>
        {
            entity.Property(e => e.Id).ValueGeneratedNever();
            entity.Property(e => e.CustomerId).HasMaxLength(100);
            entity.Property(e => e.Currency).HasMaxLength(3);
            entity.Property(e => e.Total).HasPrecision(18, 2);

            // The same check as on Catalog's products: a change to a row that somebody else changed in
            // between fails. Cancelling locks the row and does not need it. Code that forgets to, does.
            entity.Property<uint>("xmin").HasColumnType("xid").ValueGeneratedOnAddOrUpdate().IsConcurrencyToken();

            // Finds one customer's orders, for the one list the store shows.
            entity.HasIndex(e => new { e.CustomerId, e.PlacedAt }).IsDescending(false, true);

            entity.OwnsMany(e => e.Lines, line =>
            {
                line.ToTable("OrderLines");
                line.WithOwner().HasForeignKey("OrderId");
                line.HasKey("OrderId", nameof(OrderLine.ProductId));
                line.Property(l => l.ProductId).ValueGeneratedNever();
                line.Property(l => l.ProductName).HasMaxLength(200);
                line.Property(l => l.UnitPrice).HasPrecision(18, 2);
            });
        });
    }
}
