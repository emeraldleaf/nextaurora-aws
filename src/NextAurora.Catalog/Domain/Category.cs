namespace NextAurora.Catalog.Domain;

internal sealed class Category
{
    public Guid Id { get; private set; }
    public string Name { get; private set; } = "";
    public string Description { get; private set; } = "";

    private Category() { }

    public static Category Create(string name, string description)
    {
        return new Category
        {
            Id = Guid.CreateVersion7(),
            Name = name,
            Description = description
        };
    }
}
