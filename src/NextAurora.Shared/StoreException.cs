namespace NextAurora.Shared;

/// <summary>
/// The store understood the request and cannot do it. Nothing is broken, so this is logged as information and
/// sets off no alarm. The customer reads the message, so write it for them.
/// </summary>
/// <param name="subject">What the request was about, such as "Order".</param>
/// <param name="id">Which one.</param>
public abstract class StoreException(string subject, Guid id, string message, Exception? innerException = null)
    : Exception(message, innerException)
{
    public string Subject { get; } = subject;

    public Guid Id { get; } = id;
}

/// <summary>It does not fit the store as it is now. The caller gets a 409.</summary>
public abstract class ConflictException(string subject, Guid id, string message, Exception? innerException = null)
    : StoreException(subject, id, message, innerException);

/// <summary>There is no such thing, or none that this customer may know about. The caller gets a 404.</summary>
public abstract class NotFoundException(string subject, Guid id, string message)
    : StoreException(subject, id, message);
