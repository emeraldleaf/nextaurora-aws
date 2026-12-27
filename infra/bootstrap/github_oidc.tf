# How GitHub Actions signs in to AWS without a stored password or key.
#
#   1. A workflow run asks GitHub for a signed token that says which repository and branch it is.
#   2. It shows the token to AWS, which checks GitHub's signature.
#   3. If the token matches a role's trust policy below, AWS returns credentials for one hour.
#
# So there is no secret to leak or replace, and a copy of this repository gets nothing.
#
# This folder is applied by hand, from a laptop. CI cannot create the role it signs in with, and
# keeping these roles out of its reach means a deployment cannot widen its own access.

data "aws_caller_identity" "current" {}

locals {
  # GitHub's name for this repository inside the token. The numbers are permanent IDs, so someone
  # who takes over an abandoned account or repository name still does not match.
  repo_subject = "repo:${var.github_owner}@${var.github_owner_id}/${var.github_repo}@${var.github_repo_id}"

  # Pull requests get the read-only role. Only main gets the role that can change things.
  ci_roles = {
    plan  = { subject = "${local.repo_subject}:pull_request" }
    apply = { subject = "${local.repo_subject}:ref:refs/heads/main" }
  }

  # JSON has no comments, so the README's "IAM policies" section explains these files.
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

# Tells AWS to accept tokens signed by GitHub. It grants nothing yet: the trust policies below do.
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# The trust policies: who may use each role. Both conditions must hold. "aud" says the token was
# made for AWS, and "sub" says which repository, and which branch or kind of event, it came from.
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

# What each role may do once signed in.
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

# Applying also reads everything a plan reads, so ci-apply lists only what it changes. This is a policy
# of its own, attached to the role, because AWS limits what is written into a role itself to 10,240
# characters, and the two together are longer. ci-apply cannot change it: it may touch no policy but
# those inside function roles.
resource "aws_iam_policy" "ci_reads" {
  name        = "nextaurora-ci-reads"
  description = "What a deployment reads, the same as a plan"
  policy      = local.ci_policies["plan"]
}

resource "aws_iam_role_policy_attachment" "ci_apply_reads" {
  role       = aws_iam_role.ci["apply"].name
  policy_arn = aws_iam_policy.ci_reads.arn
}
