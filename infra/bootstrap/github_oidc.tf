data "aws_caller_identity" "current" {}

locals {
  repo_subject = "repo:${var.github_owner}@${var.github_owner_id}/${var.github_repo}@${var.github_repo_id}"

  # Pull requests get the read-only role. Only main gets the role that can change things.
  ci_roles = {
    plan  = { subject = "${local.repo_subject}:pull_request" }
    apply = { subject = "${local.repo_subject}:ref:refs/heads/main" }
  }

  ci_policies = {
    for name, role in local.ci_roles : name => templatefile("${path.module}/policies/ci-${name}.json.tftpl", {
      account_id   = data.aws_caller_identity.current.account_id
      region       = var.region
      fn_boundary  = aws_iam_policy.function_boundary.arn
      state_bucket = aws_s3_bucket.state.arn
      state_key    = "app/terraform.tfstate"
    })
  }
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "ci_trust" {
  for_each = local.ci_roles

  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    # StringEquals, not StringLike: a wildcard here could let a pull request assume the apply role.
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [each.value.subject]
    }
  }
}

# CI roles are named nextaurora-ci-* and function roles nextaurora-fn-*, so the
# apply role can be allowed to manage function roles without being able to edit itself.
resource "aws_iam_role" "ci" {
  for_each = local.ci_roles

  name                 = "nextaurora-ci-${each.key}"
  assume_role_policy   = data.aws_iam_policy_document.ci_trust[each.key].json
  max_session_duration = 3600
}

resource "aws_iam_role_policy" "ci" {
  for_each = local.ci_roles

  name   = "permissions"
  role   = aws_iam_role.ci[each.key].id
  policy = local.ci_policies[each.key]

  lifecycle {
    precondition {
      condition     = length(jsondecode(local.ci_policies[each.key]).Statement) > 0
      error_message = "TODO: write the statements in infra/bootstrap/policies/ci-${each.key}.json.tftpl."
    }
  }
}

# Applying also reads everything a plan reads, so ci-apply lists only what it changes.
resource "aws_iam_role_policy" "ci_apply_reads" {
  name   = "reads"
  role   = aws_iam_role.ci["apply"].id
  policy = local.ci_policies["plan"]
}
