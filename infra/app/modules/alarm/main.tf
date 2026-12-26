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

resource "aws_cloudwatch_metric_alarm" "server_errors" {
  alarm_name        = "${var.name}-server-errors"
  alarm_description = "The API answered at least one request with a 5xx error in the last five minutes. Start with the log group /aws/lambda/nextaurora-api."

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
