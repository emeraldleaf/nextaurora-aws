using AwesomeAssertions;
using NetArchTest.Rules;
using NextAurora.Catalog;
using Xunit;

namespace NextAurora.Tests;

public class ModuleBoundaryTests
{
    [Fact]
    public void A_module_exposes_only_its_front_door()
    {
        var exposed = typeof(CatalogModule).Assembly.GetExportedTypes()
            .Where(t => !t.Namespace!.EndsWith(".Migrations", StringComparison.Ordinal));

        exposed.Should().Equal(typeof(CatalogModule));
    }

    [Fact]
    public void Domain_does_not_know_about_the_database_or_the_web()
    {
        var result = Types.InAssembly(typeof(CatalogModule).Assembly)
            .That().ResideInNamespace("NextAurora.Catalog.Domain")
            .ShouldNot().HaveDependencyOnAny(
                "Microsoft.EntityFrameworkCore", "Microsoft.AspNetCore", "Npgsql", "Amazon",
                "NextAurora.Catalog.Data", "NextAurora.Catalog.Features")
            .GetResult();

        result.IsSuccessful.Should().BeTrue(because: string.Join(", ", result.FailingTypeNames ?? []));
    }
}
