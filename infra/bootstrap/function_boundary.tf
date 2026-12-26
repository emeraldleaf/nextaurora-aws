# The most any function may ever do, whatever its own policy says. A permissions boundary grants
# nothing by itself. ci-apply may only create roles that carry this one, and cannot change it, so
# a deployment cannot create a role with more access than this.
#
# The hole it closes: CI has to create roles for functions, and it writes their policies. Without a
# ceiling, anyone who can change main could write a policy that allows everything, attach it to a
# function, and run code with it. Limiting CI to certain role NAMES does not help, because the
# danger is in what the policy says.
resource "aws_iam_policy" "function_boundary" {
  name        = "nextaurora-fn-boundary"
  description = "The most any NextAurora function may do"

  policy = templatefile("${path.module}/policies/fn-boundary.json.tftpl", {
    account_id = data.aws_caller_identity.current.account_id
    region     = var.region
  })
}
