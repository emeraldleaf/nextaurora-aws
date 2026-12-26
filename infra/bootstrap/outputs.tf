output "state_bucket" {
  description = "GitHub variable TF_STATE_BUCKET."
  value       = aws_s3_bucket.state.bucket
}

output "ci_role_arns" {
  description = "GitHub variables AWS_PLAN_ROLE_ARN and AWS_APPLY_ROLE_ARN."
  value       = { for name, role in aws_iam_role.ci : name => role.arn }
}
