using AwesomeAssertions;
using NetArchTest.Rules;
using NextAurora.Catalog;
using NextAurora.Orders;
using NextAurora.Shared;
using Xunit;

namespace NextAurora.Tests;

public class ModuleBoundaryTests
{
    public static TheoryData<Type, Type[]> Modules => new()
    {
        // Orders reserves stock through the last two.
        { typeof(CatalogModule), [typeof(ICatalogStock), typeof(ReservedProduct)] },
        { typeof(OrdersModule), [] },
    };

    [Theory]
    [MemberData(nameof(Modules))]
    public void A_module_exposes_only_its_front_door(Type module, Type[] contract)
    {
        var exposed = module.Assembly.GetExportedTypes()
            .Where(t => !t.Namespace!.EndsWith(".Migrations", StringComparison.Ordinal));

        exposed.Should().BeEquivalentTo([module, .. contract]);
    }

    [Theory]
    [MemberData(nameof(Modules))]
    public void Domain_does_not_know_about_the_database_the_web_or_another_module(Type module, Type[] contract)
    {
        _ = contract;
        var root = module.Namespace;
        var otherModules = Modules.Select(m => ((Type)m[0]).Namespace!).Where(name => !string.Equals(name, root, StringComparison.Ordinal));
        var result = Types.InAssembly(module.Assembly)
            .That().ResideInNamespace($"{root}.Domain")
            .ShouldNot().HaveDependencyOnAny(
                [.. otherModules, "Microsoft.EntityFrameworkCore", "Microsoft.AspNetCore", "Npgsql", "Amazon", $"{root}.Data", $"{root}.Features"])
            .GetResult();

        result.IsSuccessful.Should().BeTrue(because: string.Join(", ", result.FailingTypeNames ?? []));
    }

    // A shared project tends to collect everything that has no better place. This one has a single job.
    [Fact]
    public void Modules_share_only_the_kinds_of_exception() =>
        typeof(StoreException).Assembly.GetExportedTypes().Should().BeEquivalentTo(
            [typeof(StoreException), typeof(ConflictException), typeof(NotFoundException)]);

    [Fact]
    public void Catalog_does_not_know_about_Orders() =>
        typeof(CatalogModule).Assembly.GetReferencedAssemblies().Select(a => a.Name).Should().NotContain(typeof(OrdersModule).Assembly.GetName().Name);
}
