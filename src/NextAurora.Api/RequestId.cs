using Amazon.Lambda.APIGatewayEvents;
using Microsoft.AspNetCore.Http.Features;

namespace NextAurora.Api;

/// <summary>
/// Gives a request the ID that API Gateway already gave it. That ID is in API Gateway's log and in the
/// "apigw-requestid" header of every answer. With it in the app's log and in error messages as well, one
/// search finds everything about a request.
/// </summary>
internal static class RequestId
{
    // ASP.NET Core writes this ID next to every log line of the request. Its own would be Lambda's trace
    // header, which is in no other log. Outside Lambda nobody calls this, and it makes up an ID.
    public static void UseApiGatewayId(IHttpRequestFeature features, object request)
    {
        if (features is IHttpRequestIdentifierFeature identifier && request is APIGatewayHttpApiV2ProxyRequest { RequestContext.RequestId: { Length: > 0 } id })
        {
            identifier.TraceIdentifier = id;
        }
    }
}
