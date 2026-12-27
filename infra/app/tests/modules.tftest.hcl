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
      "GET /products/{id}" = { function_name = "sample", invoke_arn = "arn:aws:apigateway:us-east-1:lambda:path/2015-03-31/functions/sample/invocations" }
    }
  }

  assert {
    condition     = aws_lambda_permission.this["GET /products/{id}"].source_arn == "arn:aws:execute-api:us-east-1:111122223333:mock/*/GET/products/*"
    error_message = "API Gateway may call the function for the wrong requests, or not at all."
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
    name   = "sample"
    api_id = "abc123"
    email  = "someone@example.com"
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

run "store_is_private_behind_cloudfront" {
  module {
    source = "./modules/storefront"
  }

  variables {
    name        = "sample"
    bucket_name = "sample"
    api_domain  = "abc123.execute-api.us-east-1.amazonaws.com"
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
