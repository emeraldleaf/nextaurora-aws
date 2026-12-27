using Microsoft.EntityFrameworkCore;
using NextAurora.Catalog.Domain;
using Npgsql;

namespace NextAurora.Catalog.Data;

/// <summary>
/// Catalog's tables, kept in their own PostgreSQL schema. Every module shares one database,
/// and the schema is what keeps their tables apart.
/// </summary>
internal sealed class CatalogDbContext(DbContextOptions<CatalogDbContext> options) : DbContext(options)
{
    public const string Schema = "catalog";

    public DbSet<Product> Products => Set<Product>();

    public DbSet<Category> Categories => Set<Category>();

    public static void Configure(DbContextOptionsBuilder options, NpgsqlDataSource database) =>
        options.UseNpgsql(database, npgsql => npgsql
            .MigrationsHistoryTable("__EFMigrationsHistory", Schema)
            // A connection can die while Lambda is idle, and the password can change between reading it
            // and using it. Both succeed on a second try, which opens a new connection.
            .EnableRetryOnFailure(2, TimeSpan.FromSeconds(1), [PostgresErrorCodes.InvalidPassword]));

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(Schema);

        modelBuilder.Entity<Product>(entity =>
        {
            entity.Property(e => e.Name).HasMaxLength(200);
            entity.Property(e => e.Description).HasMaxLength(2000);
            entity.Property(e => e.Price).HasPrecision(18, 2);
            entity.Property(e => e.Currency).HasMaxLength(3);
            entity.Property(e => e.SellerId).HasMaxLength(100);

            entity.HasOne(e => e.Category).WithMany().HasForeignKey(e => e.CategoryId);
            entity.HasIndex(e => e.SellerId);

            // PostgreSQL stamps every row with the transaction that last wrote it (xmin). EF checks
            // it on update, so a change based on old values is refused. Orders also lock the row first.
            entity.Property<uint>("xmin").HasColumnType("xid").ValueGeneratedOnAddOrUpdate().IsConcurrencyToken();
        });

        modelBuilder.Entity<Category>(entity =>
        {
            entity.Property(e => e.Name).HasMaxLength(100);
            entity.Property(e => e.Description).HasMaxLength(500);
        });

        SeedDemoData(modelBuilder);
    }

    // Fixed IDs and dates: a value that changed on each build would produce a new migration every time.
    private static void SeedDemoData(ModelBuilder modelBuilder)
    {
        var electronicsId = new Guid("11111111-1111-1111-1111-111111111111");
        var homeId = new Guid("22222222-2222-2222-2222-222222222222");
        var booksId = new Guid("33333333-3333-3333-3333-333333333333");

        modelBuilder.Entity<Category>().HasData(
            new { Id = electronicsId, Name = "Electronics", Description = "Phones, laptops, headphones, accessories" },
            new { Id = homeId, Name = "Home & Kitchen", Description = "Furniture, decor, appliances" },
            new { Id = booksId, Name = "Books", Description = "Fiction, non-fiction, technical" });

        // SellerId is a fixed seed value — in real usage this would be the `sub` claim from Cognito.
        const string SeedSellerId = "seed-seller-1";
        var createdAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);

        modelBuilder.Entity<Product>().HasData(
            new { Id = new Guid("a0000001-0000-0000-0000-000000000001"), Name = "NextAurora Laptop 15\"",      Description = "Demo laptop for the NextAurora portfolio system. Lightweight, fast, fictional.", Price = 1299.00m, Currency = "USD", CategoryId = electronicsId, SellerId = SeedSellerId, StockQuantity = 12, IsAvailable = true, CreatedAt = createdAt },
            new { Id = new Guid("a0000001-0000-0000-0000-000000000002"), Name = "Wireless Headphones Pro",    Description = "Bluetooth 5.3, 30-hour battery, ANC.",                                              Price = 199.00m,  Currency = "USD", CategoryId = electronicsId, SellerId = SeedSellerId, StockQuantity = 45, IsAvailable = true, CreatedAt = createdAt },
            new { Id = new Guid("a0000001-0000-0000-0000-000000000003"), Name = "USB-C Hub (8-in-1)",         Description = "HDMI 4K, 100W PD, 2x USB-A 3.0, SD/microSD, Ethernet.",                             Price = 49.00m,   Currency = "USD", CategoryId = electronicsId, SellerId = SeedSellerId, StockQuantity = 0,  IsAvailable = false, CreatedAt = createdAt },
            new { Id = new Guid("a0000002-0000-0000-0000-000000000001"), Name = "Standing Desk (Electric)",   Description = "48\" wide, dual motor, memory presets. Stable up to 250lb.",                        Price = 599.00m,  Currency = "USD", CategoryId = homeId,        SellerId = SeedSellerId, StockQuantity = 8,  IsAvailable = true, CreatedAt = createdAt },
            new { Id = new Guid("a0000002-0000-0000-0000-000000000002"), Name = "Ceramic Pour-Over Kettle",   Description = "1L gooseneck, induction-compatible.",                                                Price = 79.00m,   Currency = "USD", CategoryId = homeId,        SellerId = SeedSellerId, StockQuantity = 22, IsAvailable = true, CreatedAt = createdAt },
            new { Id = new Guid("a0000003-0000-0000-0000-000000000001"), Name = "Designing Data-Intensive Applications", Description = "Martin Kleppmann. The standard reference for distributed systems.",       Price = 45.00m,   Currency = "USD", CategoryId = booksId,       SellerId = SeedSellerId, StockQuantity = 30, IsAvailable = true, CreatedAt = createdAt },
            new { Id = new Guid("a0000003-0000-0000-0000-000000000002"), Name = "The Pragmatic Programmer (20th Anniversary)", Description = "Hunt & Thomas. Updated edition.",                                    Price = 38.00m,   Currency = "USD", CategoryId = booksId,       SellerId = SeedSellerId, StockQuantity = 15, IsAvailable = true, CreatedAt = createdAt });
    }
}
