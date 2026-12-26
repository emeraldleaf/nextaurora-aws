using System.Net;
using AwesomeAssertions;
using Xunit;

namespace NextAurora.Tests;

public class HealthTests
{
    // The first deployment has no database, so /health must work without one.
    [Fact]
    public async Task Health_works_without_a_database()
    {
        await using var factory = new ApiFactory(connectionString: null);
        using var client = factory.CreateClient();

        var response = await client.GetAsync(new Uri("/health", UriKind.Relative));

        response.StatusCode.Should().Be(HttpStatusCode.OK);
    }
}
