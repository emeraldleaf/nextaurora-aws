# The public address, and the rules for what gets through it.
#
#   route (GET /health) -> token check -> integration (how to call the function) -> permission (may it be called?)
#
# A request that matches no route gets a 404 from API Gateway, and the function never starts.
#
# AWS has two products here. This is the newer "HTTP API", which costs less and does everything this
# app needs. The older "REST API" adds caching, usage plans and request validation.

resource "aws_apigatewayv2_api" "this" {
  name          = var.name
  protocol_type = "HTTP"
}

# The function's log only has requests that reached it. This one also explains the ones that did not.
resource "aws_cloudwatch_log_group" "access" {
  #checkov:skip=CKV_AWS_158:AWS's own key is enough here. A customer key costs $1 a month.
  #checkov:skip=CKV_AWS_338:Two weeks is enough to look into a problem in a demo.
  name              = "/aws/apigateway/${var.name}"
  retention_in_days = 14
}

# A stage is a published version of the API. The one named $default answers at the root of the
# address, with no /prod or /dev in front, and auto_deploy publishes every change to the routes.
resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.this.id
  name        = "$default"
  auto_deploy = true

  # The URL is public, so a low limit reduces what a flood of requests can cost. AWS applies
  # it on a best-effort basis, so it is not a cap. Only a billing alarm tells you about spend.
  default_route_settings {
    throttling_burst_limit = 10
    throttling_rate_limit  = 5
  }

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.access.arn

    # No IP address, so the log holds no personal data.
    format = jsonencode({
      requestId         = "$context.requestId"
      time              = "$context.requestTime"
      method            = "$context.httpMethod"
      path              = "$context.path"
      route             = "$context.routeKey"
      status            = "$context.status"
      latencyMs         = "$context.responseLatency"
      functionLatencyMs = "$context.integrationLatency"
      error             = "$context.error.message"
      functionError     = "$context.integrationErrorMessage"
    })
  }
}

# How a route calls the function. AWS_PROXY hands over the whole request and returns the function's
# answer as it is, so routing details and status codes stay in the .NET code. Format 2.0 is the one
# Program.cs asks for with LambdaEventSource.HttpApi. The two must match.
resource "aws_apigatewayv2_integration" "this" {
  for_each = var.routes

  api_id                 = aws_apigatewayv2_api.this.id
  integration_type       = "AWS_PROXY"
  integration_uri        = each.value.invoke_arn
  payload_format_version = "2.0"
}

# Checks the token a signed-in customer sends: Cognito signed it, for this store, and it has not run
# out. API Gateway does this before it calls the function, so a request without a good token costs
# nothing to refuse. It passes the customer's ID on to the function.
resource "aws_apigatewayv2_authorizer" "customers" {
  name             = "customers"
  api_id           = aws_apigatewayv2_api.this.id
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    issuer   = var.token_issuer
    audience = [var.token_audience]
  }
}

# Which requests are let in. Anything not listed here cannot reach the code at all.
resource "aws_apigatewayv2_route" "this" {
  #checkov:skip=CKV_AWS_309:The catalog is public. Routes with signed_in need a token.
  for_each = var.routes

  api_id    = aws_apigatewayv2_api.this.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.this[each.key].id}"

  authorization_type = each.value.signed_in ? "JWT" : "NONE"
  authorizer_id      = each.value.signed_in ? aws_apigatewayv2_authorizer.customers.id : null

  # Cognito also hands out an ID token, which is about the customer and not meant for an API. Only the
  # access token has scopes, so asking for one keeps the ID token out.
  authorization_scopes = each.value.signed_in ? ["openid"] : null
}

# A resource policy on the function: only this API, and only this route, may invoke it.
resource "aws_lambda_permission" "this" {
  for_each = var.routes

  statement_id  = "AllowApi-${replace(each.key, "/[^a-zA-Z0-9]+/", "-")}"
  action        = "lambda:InvokeFunction"
  function_name = each.value.function_name
  principal     = "apigateway.amazonaws.com"
  # A path parameter such as {id} becomes a wildcard.
  source_arn = "${aws_apigatewayv2_api.this.execution_arn}/*/${replace(replace(each.key, " ", ""), "/{[^}]+}/", "*")}"
}
