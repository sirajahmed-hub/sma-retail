namespace SmaRetail.Services;

/// <summary>
/// Who is reading the tags of which item at this moment, so that two people who work through one list at two computers do not take the same item.
/// It is about the next few seconds only, so it is kept in memory. Whoever stops telling loses the item.
/// </summary>
public sealed class ReadingNow(TimeProvider clock)
{
    public sealed record Busy(string Code, string Name);

    private static readonly TimeSpan Lasts = TimeSpan.FromSeconds(20);
    private readonly Dictionary<(Guid User, Guid Window), (string Code, string Name, DateTimeOffset Until)> _now = [];
    private readonly Lock _gate = new();

    /// <summary>Takes an item, unless someone else has it, and lets go of the one before. "" takes nothing. Returns what the others have.</summary>
    public List<Busy> Tell(Guid user, Guid window, string name, string code)
    {
        lock (_gate)
        {
            var now = clock.GetUtcNow();
            foreach (var old in _now.Where(x => x.Value.Until <= now).Select(x => x.Key).ToList()) _now.Remove(old);
            _now.Remove((user, window));
            var others = _now.Values.Select(x => new Busy(x.Code, x.Name)).ToList();
            if (code != "" && _now.Count < 1000 && others.All(x => x.Code != code)) _now[(user, window)] = (code, name, now + Lasts);
            return others;
        }
    }
}
