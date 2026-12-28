# One Lambda function and everything it needs: the code package, a log group, and a role.
# The API and the migrate function both use this module, so both get the same safe settings.
#
# Three separate documents decide what a function may do:
#   - The trust policy says WHO may use the role: only the Lambda service.
#   - The permissions policy says WHAT the role may do. See ../../policies.
#   - The permissions boundary is a ceiling. An action works only if the policy AND the boundary
#     allow it, so a mistake in the policy cannot reach further than the boundary.

locals {
  function_name = "nextaurora-${var.name}"
  policy        = templatefile(var.policy_template, merge(var.policy_values, { log_group_arn = aws_cloudwatch_log_group.this.arn }))
}

# Zips the output of dotnet publish. The fixed file mode makes the zip the same on every machine.
# Otherwise the hash below would change, and Terraform would redeploy code that did not.
data "archive_file" "package" {
  type             = "zip"
  source_dir       = var.publish_dir
  output_path      = "${path.root}/../../artifacts/${var.name}.zip"
  output_file_mode = "0644"
}

# Terraform owns the log group, so the function never needs logs:CreateLogGroup.
resource "aws_cloudwatch_log_group" "this" {
  #checkov:skip=CKV_AWS_158:AWS's own key is enough here. A customer key costs $1 a month.
  #checkov:skip=CKV_AWS_338:Two weeks is enough to look into a problem in a demo.
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = 14
}

# The trust policy.
data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

# The role the code runs as. Lambda gives the code short-lived credentials for it, so there are no
# keys to store or leak. The prefix matters: CI may only manage roles named nextaurora-fn-*.
resource "aws_iam_role" "this" {
  name                 = "nextaurora-fn-${var.name}"
  assume_role_policy   = data.aws_iam_policy_document.trust.json
  permissions_boundary = var.permissions_boundary_arn
}

# The permissions policy, filled in with this function's own log group and database secret.
resource "aws_iam_role_policy" "this" {
  name   = "permissions"
  role   = aws_iam_role.this.id
  policy = local.policy

  lifecycle {
    # An empty policy is valid to AWS, but the function could not even write a log. Fail early instead.
    precondition {
      condition     = length(jsondecode(local.policy).Statement) > 0
      error_message = "TODO: write the statements in ${var.policy_template}."
    }
  }
}

# The function itself. arm64 runs on AWS's own processors, which cost less than x86 for the same time.
resource "aws_lambda_function" "this" {
  #checkov:skip=CKV_AWS_50:The API is traced, see tracing_enabled. The migrate function runs once per deployment, and its log is enough.
  #checkov:skip=CKV_AWS_116:Every caller waits for the answer, so no failed event is left over to keep.
  #checkov:skip=CKV_AWS_173:The variables hold no secrets, and AWS encrypts them with its own key.
  #checkov:skip=CKV_AWS_272:Only the CI role can change the code, so signing would protect against nothing new.
  function_name = local.function_name
  role          = aws_iam_role.this.arn
  runtime       = "dotnet10"
  architectures = ["arm64"]
  handler       = var.handler
  filename      = data.archive_file.package.output_path
  # How Terraform notices new code: the file name stays the same, but the hash of its content changes.
  source_code_hash = data.archive_file.package.output_base64sha256
  memory_size      = var.memory_mb
  timeout          = var.timeout_seconds

  # A hard limit on copies running at once. Each copy opens its own database connections.
  reserved_concurrent_executions = var.max_concurrency

  # JSON logs can be searched by field. Naming our log group here also makes Terraform create it
  # first, with its 14-day limit in place.
  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.this.name
  }

  # "Active" makes Lambda trace one request a second, and 5% of any others. With "PassThrough" it only
  # follows a caller that traces already, and API Gateway's HTTP APIs never do. So that means off.
  tracing_config {
    mode = var.tracing ? "Active" : "PassThrough"
  }

  # "dynamic" writes a block only when there is something to put in it. With the database off, the
  # function has no settings and no network. Adding these two blocks to a function that already
  # exists needs a second run: see "Turn the database on" in the README.
  dynamic "environment" {
    for_each = length(var.environment) > 0 ? [var.environment] : []

    content {
      variables = environment.value
    }
  }

  dynamic "vpc_config" {
    for_each = var.vpc[*]

    content {
      subnet_ids         = vpc_config.value.subnet_ids
      security_group_ids = vpc_config.value.security_group_ids
    }
  }

  # The function mentions the role but not the policy, so Terraform would not know to wait for it.
  # Without this, the function could run before it is allowed to write logs.
  depends_on = [aws_iam_role_policy.this]
}
