locals {
  function_name = "nextaurora-${var.name}"
  policy        = templatefile(var.policy_template, merge(var.policy_values, { log_group_arn = aws_cloudwatch_log_group.this.arn }))
}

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

data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "this" {
  name                 = "nextaurora-fn-${var.name}"
  assume_role_policy   = data.aws_iam_policy_document.trust.json
  permissions_boundary = var.permissions_boundary_arn
}

resource "aws_iam_role_policy" "this" {
  name   = "permissions"
  role   = aws_iam_role.this.id
  policy = local.policy

  lifecycle {
    precondition {
      condition     = length(jsondecode(local.policy).Statement) > 0
      error_message = "TODO: write the statements in ${var.policy_template}."
    }
  }
}

resource "aws_lambda_function" "this" {
  #checkov:skip=CKV_AWS_50:One function and one database. The logs already show where the time goes.
  #checkov:skip=CKV_AWS_116:Every caller waits for the answer, so no failed event is left over to keep.
  #checkov:skip=CKV_AWS_173:The variables hold no secrets, and AWS encrypts them with its own key.
  #checkov:skip=CKV_AWS_272:Only the CI role can change the code, so signing would protect against nothing new.
  function_name    = local.function_name
  role             = aws_iam_role.this.arn
  runtime          = "dotnet10"
  architectures    = ["arm64"]
  handler          = var.handler
  filename         = data.archive_file.package.output_path
  source_code_hash = data.archive_file.package.output_base64sha256
  memory_size      = var.memory_mb
  timeout          = var.timeout_seconds

  reserved_concurrent_executions = var.max_concurrency

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.this.name
  }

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

  depends_on = [aws_iam_role_policy.this]
}
