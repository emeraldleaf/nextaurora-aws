using AwesomeAssertions;
using Npgsql;
using Xunit;

namespace NextAurora.Tests;

/// <summary>
/// What a mistake in the API cannot do, because its database user may not. What it can do is in every other test:
/// they all sign in as a user with the same rights.
/// </summary>
public sealed class DatabaseAccessTests(StoreFixture store) : IClassFixture<StoreFixture>
{
    [Theory]
    [InlineData("""DROP TABLE orders."Orders" CASCADE""")]
    [InlineData("""ALTER TABLE catalog."Products" ADD COLUMN "Extra" int""")]
    [InlineData("""CREATE TABLE orders."Mine" (id int)""")]
    [InlineData("""TRUNCATE orders."Orders" CASCADE""")]
    [InlineData("""DELETE FROM orders."Orders" """)]
    [InlineData("""UPDATE orders."Orders" SET "CustomerId" = 'somebody else'""")]
    [InlineData("""UPDATE orders."OrderLines" SET "UnitPrice" = 0""")]
    [InlineData("""UPDATE catalog."Products" SET "Price" = 0""")]
    [InlineData("""INSERT INTO catalog."Categories" SELECT * FROM catalog."Categories" """)]
    [InlineData("CREATE ROLE another LOGIN")]
    [InlineData("GRANT ALL ON ALL TABLES IN SCHEMA orders TO PUBLIC")]
    public async Task The_API_may_not(string sql)
    {
        await using var command = store.Database.CreateCommand(sql);
        var attempt = async () => await command.ExecuteNonQueryAsync();

        (await attempt.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be(PostgresErrorCodes.InsufficientPrivilege);
    }
}
