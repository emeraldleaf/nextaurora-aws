output "arns" {
  description = "Every alarm there is, for the dashboard."
  value       = concat([aws_cloudwatch_metric_alarm.server_errors.arn], aws_cloudwatch_metric_alarm.database_storage[*].arn)
}
