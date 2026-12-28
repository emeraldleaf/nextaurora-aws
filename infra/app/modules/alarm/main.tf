# Emails the owner about the two things that need a person: requests that fail, and a disk that fills up.
# Everything else is on the dashboard. An alarm that needs nobody teaches people to ignore the next one.
#
#   API Gateway's own 5xx count -> alarm -> topic -> email
#   the database's free space   -> alarm ->
#
# The 5xx count comes from API Gateway and not from our code, so it also covers failures our code never
# sees, such as a function that crashes or runs out of time. AWS records it without any setup.
#
# An alarm cannot send email itself. It posts to a topic, and the topic passes the message on to
# everyone who subscribed, so another reader later needs one more subscription and nothing else.

resource "aws_sns_topic" "this" {
  #checkov:skip=CKV_AWS_26:The messages hold no private data. CloudWatch needs a customer key at $1 a month to use an encrypted topic.
  name = "${var.name}-alarms"
}

# AWS sends a confirmation link first. Nothing else arrives until it is clicked.
resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.this.arn
  protocol  = "email"
  endpoint  = var.email
}

# Was there at least one 5xx in the last five minutes? CloudWatch asks this about once a minute. One
# is enough, because this API gets few requests and each failure is worth a look. A busy API would alarm on a percentage instead.
resource "aws_cloudwatch_metric_alarm" "server_errors" {
  alarm_name        = "${var.name}-server-errors"
  alarm_description = "The API answered at least one request with a 5xx error in the last five minutes. Latest errors on the dashboard says which exception it was: ${var.dashboard_url}"

  namespace   = "AWS/ApiGateway"
  metric_name = "5xx"
  dimensions  = { ApiId = var.api_id }
  statistic   = "Sum"
  period      = 300

  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  evaluation_periods  = 1

  # No requests means no data, which is normal here and not an error.
  treat_missing_data = "notBreaching"

  alarm_actions = [aws_sns_topic.this.arn]
}

# PostgreSQL stops when its disk is full. This leaves days to act, not minutes: allocated_storage
# in the database module can be raised while the store is open, but never lowered again.
resource "aws_cloudwatch_metric_alarm" "database_storage" {
  count = var.database_identifier == null ? 0 : 1

  alarm_name        = "${var.name}-database-storage"
  alarm_description = "The database has less than 2 GB of disk left, and stops when it is full. See what grew, or raise allocated_storage in infra/app/modules/database. Dashboard: ${var.dashboard_url}"

  namespace   = "AWS/RDS"
  metric_name = "FreeStorageSpace"
  dimensions  = { DBInstanceIdentifier = var.database_identifier }
  statistic   = "Minimum"
  period      = 300

  comparison_operator = "LessThanThreshold"
  threshold           = 2 * 1024 * 1024 * 1024 # AWS reports it in bytes.
  evaluation_periods  = 1

  alarm_actions = [aws_sns_topic.this.arn]
}
