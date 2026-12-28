# Built from the name and not from the dashboard, because the alarms link here and the dashboard shows the
# alarms. If each waited for the other to exist, neither could be created.
output "url" {
  description = "Where to open it. Only people who may sign in to the AWS account can."
  value       = "https://${local.region}.console.aws.amazon.com/cloudwatch/home?region=${local.region}#dashboards/dashboard/${var.name}"
}

output "body" {
  description = "The page itself, as JSON. The tests read it."
  value       = aws_cloudwatch_dashboard.this.dashboard_body
}
