namespace NextAurora.Catalog.Features;

/// <summary>Page inputs from a caller, made safe. Out-of-range values fall back rather than fail.</summary>
internal sealed record Paging
{
    public const int DefaultSize = 50;
    public const int MaxSize = 100;

    public Paging(int page, int pageSize)
    {
        Size = pageSize is < 1 or > MaxSize ? DefaultSize : pageSize;

        // Worked out as a long: a huge page number would overflow an int into a negative offset.
        var offset = (Math.Max(page, 1) - 1L) * Size;
        Offset = (int)Math.Min(offset, int.MaxValue);
    }

    public int Size { get; }

    public int Offset { get; }
}
