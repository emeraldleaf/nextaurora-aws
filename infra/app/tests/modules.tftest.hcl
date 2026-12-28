# What each module promises, checked on its own.
mock_provider "aws" {
  source = "./tests/mocks"
}

run "api_admits_only_its_routes" {
  module {
    source = "./modules/http_api"
  }

  variables {
    name = "sample"
    routes = {
      "GET /products/{id}" = { function_name = "sample", signed_in = false, invoke_arn = "arn:aws:apigateway:us-east-1:lambda:path/2015-03-31/functions/sample/invocations" }
      "GET /orders"        = { function_name = "sample", signed_in = true, invoke_arn = "arn:aws:apigateway:us-east-1:lambda:path/2015-03-31/functions/sample/invocations" }
    }
    token_issuer   = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_mock"
    token_audience = "store"
  }

  assert {
    condition     = aws_lambda_permission.this["GET /products/{id}"].source_arn == "arn:aws:execute-api:us-east-1:111122223333:mock/*/GET/products/*"
    error_message = "API Gateway may call the function for the wrong requests, or not at all."
  }

  assert {
    condition = (
      aws_apigatewayv2_route.this["GET /orders"].authorization_type == "JWT" &&
      aws_apigatewayv2_route.this["GET /orders"].authorizer_id == aws_apigatewayv2_authorizer.customers.id &&
      aws_apigatewayv2_route.this["GET /orders"].authorization_scopes == toset(["openid"]) &&
      aws_apigatewayv2_route.this["GET /products/{id}"].authorization_type == "NONE"
    )
    error_message = "A route for customers must ask for an access token, and a public one must not."
  }

  assert {
    condition = (
      one(aws_apigatewayv2_authorizer.customers.jwt_configuration).issuer == var.token_issuer &&
      one(aws_apigatewayv2_authorizer.customers.jwt_configuration).audience == toset([var.token_audience])
    )
    error_message = "Tokens from another sign-in system, or made for another app, would be accepted."
  }

  assert {
    condition     = aws_apigatewayv2_stage.default.access_log_settings[0].destination_arn == aws_cloudwatch_log_group.access.arn
    error_message = "Requests are not logged."
  }

  assert {
    condition     = jsondecode(aws_apigatewayv2_stage.default.access_log_settings[0].format).status == "$context.status"
    error_message = "The log format is not JSON with a status."
  }
}

run "database_is_private" {
  module {
    source = "./modules/database"
  }

  variables {
    name               = "sample"
    subnet_ids         = ["subnet-1", "subnet-2"]
    security_group_ids = ["sg-1"]
  }

  assert {
    condition     = !aws_db_instance.this.publicly_accessible && aws_db_instance.this.storage_encrypted
    error_message = "The database must be private and encrypted."
  }

  assert {
    condition     = aws_db_instance.this.manage_master_user_password && aws_db_instance.this.password == null
    error_message = "RDS must own the password, so that it never reaches the state file."
  }

  assert {
    condition     = aws_secretsmanager_secret_version.api.secret_string == "" || aws_secretsmanager_secret_version.api.secret_string == null
    error_message = "The password of the API's user is in the state file. Only secret_string_wo keeps it out."
  }
}

run "network_is_closed" {
  module {
    source = "./modules/network"
  }

  variables {
    name = "sample"
  }

  assert {
    condition = alltrue([
      for rule in concat(values(aws_vpc_security_group_ingress_rule.from_lambda), values(aws_vpc_security_group_egress_rule.lambda)) :
      rule.cidr_ipv4 == null && rule.cidr_ipv6 == null && rule.referenced_security_group_id != null
    ])
    error_message = "Every rule must name a security group, never a range of addresses."
  }

  assert {
    condition     = length(distinct(aws_subnet.private[*].availability_zone)) == 2
    error_message = "RDS needs subnets in two zones."
  }
}

run "alarm_reaches_the_owner" {
  module {
    source = "./modules/alarm"
  }

  variables {
    name                = "sample"
    api_id              = "abc123"
    database_identifier = "sample"
    dashboard_url       = "https://dashboard.example.com"
    email               = "someone@example.com"
  }

  assert {
    condition = (
      aws_cloudwatch_metric_alarm.database_storage[0].dimensions.DBInstanceIdentifier == "sample" &&
      contains(aws_cloudwatch_metric_alarm.database_storage[0].alarm_actions, aws_sns_topic.this.arn)
    )
    error_message = "The storage alarm watches the wrong database, or tells nobody."
  }

  assert {
    condition = alltrue([
      for alarm in [aws_cloudwatch_metric_alarm.server_errors, aws_cloudwatch_metric_alarm.database_storage[0]] :
      strcontains(alarm.alarm_description, "https://dashboard.example.com")
    ])
    error_message = "The email must say where to look."
  }

  assert {
    condition     = aws_cloudwatch_metric_alarm.server_errors.dimensions.ApiId == "abc123" && contains(aws_cloudwatch_metric_alarm.server_errors.alarm_actions, aws_sns_topic.this.arn)
    error_message = "The alarm watches the wrong API, or tells nobody."
  }

  assert {
    condition     = aws_sns_topic_subscription.email.topic_arn == aws_sns_topic.this.arn
    error_message = "The address is not subscribed to the alarm."
  }
}

run "dashboard_shows_what_exists" {
  module {
    source = "./modules/dashboard"
  }

  variables {
    name                = "sample"
    api_id              = "abc123"
    function_name       = "sample"
    function_log_group  = "/aws/lambda/sample"
    database_identifier = "sample"
    alarm_arns          = ["arn:aws:cloudwatch:us-east-1:111122223333:alarm:sample"]
  }

  assert {
    condition = (
      [for widget in jsondecode(aws_cloudwatch_dashboard.this.dashboard_body).widgets : widget.properties.title if widget.type == "alarm"] == ["Alarms"] &&
      length(jsondecode(aws_cloudwatch_dashboard.this.dashboard_body).widgets) == 11
    )
    error_message = "A panel is missing."
  }

  assert {
    condition = alltrue([
      for widget in jsondecode(aws_cloudwatch_dashboard.this.dashboard_body).widgets :
      startswith(widget.properties.query, "SOURCE '/aws/lambda/sample'\n") if widget.type == "log"
    ])
    error_message = "A query reads the wrong log."
  }

  # Without the text that the box replaces, everybody would see every customer whatever they type.
  assert {
    condition = length([
      # Only the log panels have a query.
      for widget in jsondecode(aws_cloudwatch_dashboard.this.dashboard_body).widgets : widget
      if strcontains(try(widget.properties.query, ""), jsondecode(aws_cloudwatch_dashboard.this.dashboard_body).variables[0].pattern)
    ]) == 1
    error_message = "The box for a customer's ID changes no query."
  }

  # Panels that overlap are moved by the console, and the page looks different from this code.
  assert {
    condition = length(flatten([
      for w in jsondecode(aws_cloudwatch_dashboard.this.dashboard_body).widgets : [for x in range(w.x, w.x + w.width) : [for y in range(w.y, w.y + w.height) : "${x},${y}"]]
      ])) == length(distinct(flatten([
        for w in jsondecode(aws_cloudwatch_dashboard.this.dashboard_body).widgets : [for x in range(w.x, w.x + w.width) : [for y in range(w.y, w.y + w.height) : "${x},${y}"]]
    ])))
    error_message = "Two panels are in the same place."
  }
}

run "store_is_private_behind_cloudfront" {
  module {
    source = "./modules/storefront"
  }

  variables {
    name        = "sample"
    bucket_name = "sample"
    api_domain  = "abc123.execute-api.us-east-1.amazonaws.com"
    login_url   = "https://sample.auth.us-east-1.amazoncognito.com"
  }

  assert {
    condition = contains(
      split("; ", one(one(aws_cloudfront_response_headers_policy.this.security_headers_config).content_security_policy).content_security_policy),
      "connect-src 'self' https://sample.auth.us-east-1.amazoncognito.com"
    )
    error_message = "The store must be able to finish a sign-in, and must send data nowhere else."
  }

  assert {
    condition = alltrue([
      aws_s3_bucket_public_access_block.this.block_public_acls,
      aws_s3_bucket_public_access_block.this.block_public_policy,
      aws_s3_bucket_public_access_block.this.ignore_public_acls,
      aws_s3_bucket_public_access_block.this.restrict_public_buckets,
    ])
    error_message = "The bucket must refuse public access in every way."
  }

  assert {
    condition = (
      one(data.aws_iam_policy_document.bucket.statement).actions == toset(["s3:GetObject"]) &&
      one(one(data.aws_iam_policy_document.bucket.statement).condition).values == tolist([aws_cloudfront_distribution.this.arn])
    )
    error_message = "Only this distribution may read the bucket, and it may only read."
  }

  assert {
    condition = (
      aws_cloudfront_distribution.this.ordered_cache_behavior[0].path_pattern == "/api/*" &&
      aws_cloudfront_distribution.this.ordered_cache_behavior[0].target_origin_id == "api" &&
      aws_cloudfront_distribution.this.ordered_cache_behavior[0].cache_policy_id == "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    )
    error_message = "API requests must reach the API, and must not be cached."
  }

  assert {
    condition = (
      one(aws_cloudfront_distribution.this.default_cache_behavior[0].function_association).function_arn == aws_cloudfront_function.pages.arn &&
      length(aws_cloudfront_distribution.this.ordered_cache_behavior[0].function_association) == 0
    )
    error_message = "Unknown pages must open the store, and API addresses must stay as they are."
  }
}

run "sign_in_needs_a_second_step" {
  module {
    source = "./modules/sign_in"
  }

  variables {
    name          = "sample"
    domain_prefix = "sample"
    store_url     = "https://store.example.com/"
  }

  assert {
    condition = (
      aws_cognito_user_pool.this.mfa_configuration == "ON" &&
      one(aws_cognito_user_pool.this.software_token_mfa_configuration).enabled &&
      length(aws_cognito_user_pool.this.sms_configuration) == 0
    )
    error_message = "Everyone needs a code from an authenticator app, and nobody may use text messages."
  }

  assert {
    condition = (
      !aws_cognito_user_pool_client.store.generate_secret &&
      aws_cognito_user_pool_client.store.allowed_oauth_flows == toset(["code"]) &&
      aws_cognito_user_pool_client.store.explicit_auth_flows == toset(["ALLOW_REFRESH_TOKEN_AUTH"])
    )
    error_message = "Signing in must go through the sign-in page, and a web page cannot keep a secret."
  }

  assert {
    condition     = aws_cognito_user_pool_client.store.callback_urls == toset(["https://store.example.com/"])
    error_message = "A sign-in could be sent to another site."
  }

  assert {
    condition     = output.login_url == "https://sample.auth.us-east-1.amazoncognito.com"
    error_message = "The store would open the wrong sign-in page."
  }
}
