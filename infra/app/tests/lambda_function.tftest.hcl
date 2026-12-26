mock_provider "aws" {
  source = "./tests/mocks"
}

mock_provider "archive" {}

variables {
  name            = "sample"
  handler         = "Sample"
  publish_dir     = "tests"
  policy_template = "tests/policy.json.tftpl"

  permissions_boundary_arn = "arn:aws:iam::111122223333:policy/sample-boundary"
}

run "role_has_a_ceiling" {
  command = plan

  module {
    source = "./modules/lambda_function"
  }

  assert {
    condition     = aws_iam_role.this.permissions_boundary == var.permissions_boundary_arn
    error_message = "The role has no permissions boundary, so CI is not allowed to create it."
  }
}

run "attached_and_limited" {
  module {
    source = "./modules/lambda_function"
  }

  variables {
    max_concurrency = 20
    timeout_seconds = 120
    environment     = { Database__Host = "db" }
    vpc             = { subnet_ids = ["subnet-1"], security_group_ids = ["sg-1"] }
  }

  assert {
    condition     = aws_lambda_function.this.reserved_concurrent_executions == 20 && aws_lambda_function.this.timeout == 120
    error_message = "The limits do not reach the function."
  }

  assert {
    condition     = length(aws_lambda_function.this.vpc_config) == 1 && aws_lambda_function.this.environment[0].variables.Database__Host == "db"
    error_message = "The function cannot reach the database, or does not know where it is."
  }
}

# Follows the run above, so it also proves that switching off undoes everything.
run "detached_and_unlimited" {
  module {
    source = "./modules/lambda_function"
  }

  assert {
    condition     = length(aws_lambda_function.this.vpc_config) == 0 && length(aws_lambda_function.this.environment) == 0
    error_message = "The function is still attached to the network."
  }

  assert {
    condition     = coalesce(aws_lambda_function.this.reserved_concurrent_executions, -1) == -1
    error_message = "The limit was left behind."
  }
}

run "an_empty_policy_is_refused" {
  command = plan

  module {
    source = "./modules/lambda_function"
  }

  variables {
    policy_template = "tests/empty-policy.json.tftpl"
  }

  # The policy contains the log group's ARN, so Terraform must know it to check this in a plan.
  override_resource {
    target          = aws_cloudwatch_log_group.this
    override_during = plan
    values          = { arn = "arn:aws:logs:us-east-1:111122223333:log-group:mock" }
  }

  expect_failures = [aws_iam_role_policy.this]
}
