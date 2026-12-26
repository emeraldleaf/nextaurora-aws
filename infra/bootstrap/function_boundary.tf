# The most any function may ever do, whatever its own policy says. A permissions boundary grants
# nothing by itself. ci-apply may only create roles that carry this one, and cannot change it, so
# a deployment cannot create a role with more access than this.
resource "aws_iam_policy" "function_boundary" {
  name        = "nextaurora-fn-boundary"
  description = "The most any NextAurora function may do"

  policy = templatefile("${path.module}/policies/fn-boundary.json.tftpl", {
    account_id = data.aws_caller_identity.current.account_id
    region     = var.region
  })
}
