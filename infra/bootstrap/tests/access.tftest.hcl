# The rules about who may do what, checked on the finished policies. It creates nothing.
#
# AWS reads iam:PassRole and iam:passrole as the same action, so actions are compared in lower case.
#
# This folder is applied by hand, so nothing else stands between a mistake here and AWS. okl/setup.sh
# ties each rule to a lesson, so that a change to these files has to pass this again.
mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "111122223333" }
  }

  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }

  mock_resource "aws_iam_policy" {
    defaults = { arn = "arn:aws:iam::111122223333:policy/boundary" }
  }

  mock_resource "aws_iam_openid_connect_provider" {
    defaults = { arn = "arn:aws:iam::111122223333:oidc-provider/mock" }
  }

  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::mock" }
  }
}

variables {
  account_id        = "111122223333"
  region            = "us-east-1"
  state_bucket_name = "mock"
  github_owner      = "owner"
  github_owner_id   = "1"
  github_repo       = "repo"
  github_repo_id    = "2"
}

# One wildcard, or one more value, could let a pull request sign in as ci-apply.
run "sign_in_is_exact" {
  assert {
    condition = {
      for name, trust in data.aws_iam_policy_document.ci_trust : name => [
        for statement in trust.statement : {
          for condition in statement.condition : condition.variable => "${condition.test} ${join(" or ", condition.values)}"
        }
      ]
      } == {
      plan = [{
        "token.actions.githubusercontent.com:aud" = "StringEquals sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = "StringEquals repo:owner@1/repo@2:pull_request"
      }]
      apply = [{
        "token.actions.githubusercontent.com:aud" = "StringEquals sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = "StringEquals repo:owner@1/repo@2:ref:refs/heads/main"
      }]
    }
    error_message = "Only pull requests of this repository may use ci-plan, and only its main branch may use ci-apply."
  }
}

# A pull request runs code that nobody has reviewed yet.
run "pull_requests_only_read" {
  assert {
    condition = alltrue([
      for statement in jsondecode(aws_iam_role_policy.ci["plan"].policy).Statement : can(statement.Action) && alltrue([
        for action in flatten([statement.Action]) :
        can(regex("^([a-z0-9-]+:(get|list|describe)[a-z]*|apigateway:get)$", lower(action))) && lower(action) != "secretsmanager:getsecretvalue"
      ])
    ])
    error_message = "ci-plan may do more than read, or may read passwords."
  }

  assert {
    condition     = aws_iam_policy.ci_reads.policy == aws_iam_role_policy.ci["plan"].policy
    error_message = "What ci-apply gets as its reads must be exactly what ci-plan may read."
  }
}

# Without these, a deployment could give itself full access: write a role that has it, or borrow one.
run "deployments_cannot_widen_their_access" {
  assert {
    condition = alltrue([
      for statement in jsondecode(aws_iam_role_policy.ci["apply"].policy).Statement :
      can(statement.Action) && can(statement.Resource) && alltrue([for action in flatten([statement.Action]) : can(regex("^[a-z0-9-]+:[a-z]+$", lower(action)))])
    ])
    error_message = "Every ci-apply statement must name its actions in full, without wildcards."
  }

  assert {
    condition = alltrue([
      for statement in jsondecode(aws_iam_role_policy.ci["apply"].policy).Statement : alltrue([
        for resource in flatten([statement.Resource]) :
        can(regex("^arn:aws:iam::111122223333:role/(nextaurora-fn-\\*|aws-service-role/[A-Za-z./]+)$", resource))
      ]) if anytrue([for action in flatten([statement.Action]) : can(regex("^(iam|sts):", lower(action)))])
    ])
    error_message = "ci-apply may only touch function roles, and the roles that AWS services make for themselves."
  }

  assert {
    condition = alltrue([
      for statement in jsondecode(aws_iam_role_policy.ci["apply"].policy).Statement :
      try(statement.Condition.StringEquals["iam:PermissionsBoundary"], "") == aws_iam_policy.function_boundary.arn
      if length(setintersection([for action in flatten([statement.Action]) : lower(action)], ["iam:createrole", "iam:putrolepolicy"])) > 0
    ])
    error_message = "ci-apply may only create or change a role that carries the permissions boundary."
  }

  assert {
    condition = alltrue([
      for statement in jsondecode(aws_iam_role_policy.ci["apply"].policy).Statement :
      try(statement.Condition.StringEquals["iam:PassedToService"], "") == "lambda.amazonaws.com"
      if contains([for action in flatten([statement.Action]) : lower(action)], "iam:passrole")
    ])
    error_message = "ci-apply may only give a role to Lambda."
  }

  assert {
    condition = length(setintersection(
      [for action in flatten([for statement in jsondecode(aws_iam_role_policy.ci["apply"].policy).Statement : statement.Action]) : lower(action)],
      [
        "iam:attachrolepolicy", "iam:deleterolepermissionsboundary", "iam:putrolepermissionsboundary",
        "iam:updateassumerolepolicy", "s3:putbucketacl", "s3:putbucketownershipcontrols", "s3:putobjectacl",
      ]
    )) == 0
    error_message = "ci-apply could get around the boundary, or open a bucket with an access control list."
  }

  assert {
    condition = alltrue([
      for action in flatten([for statement in jsondecode(aws_iam_policy.function_boundary.policy).Statement : statement.Action]) :
      can(regex("^((logs|secretsmanager|ec2):[a-z]+|xray:put(telemetryrecords|tracesegments))$", lower(action)))
    ])
    error_message = "The boundary itself allows something no function needs."
  }
}
