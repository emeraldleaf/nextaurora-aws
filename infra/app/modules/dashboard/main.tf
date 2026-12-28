# One page that answers "is the store all right, and if not, what is wrong?"
#
#   metrics, which AWS counts by itself -> graphs   (alarms, requests, speed, database)
#   log lines, which the app writes     -> queries  (latest errors, customer sessions, orders, cold starts)
#
# The metrics cost nothing extra, and an account gets three dashboards for free. A query runs only while
# somebody looks at the page, and costs $0.005 for each GB of log it reads. This app writes a few MB.
#
# The page is 24 columns wide, and x and y say where a panel starts. What needs the database comes last,
# so the page still looks whole without it.

data "aws_region" "current" {}

locals {
  region = data.aws_region.current.region

  # Every graph has these in common. "period" is the length of time, in seconds, behind each point.
  graph = { region = local.region, view = "timeSeries", period = 300 }

  alarms = [{
    type       = "alarm", x = 0, y = 0, width = 24, height = 2
    properties = { title = "Alarms", alarms = var.alarm_arns }
  }]

  api = [
    {
      type = "metric", x = 0, y = 2, width = 8, height = 6
      properties = merge(local.graph, {
        title = "Requests, refused (4xx) and failed (5xx)"
        stat  = "Sum"
        metrics = [
          ["AWS/ApiGateway", "Count", "ApiId", var.api_id, { label = "Requests", color = "#1f77b4" }],
          [".", "4xx", ".", ".", { label = "4xx", color = "#ff7f0e" }],
          [".", "5xx", ".", ".", { label = "5xx", color = "#d62728" }],
        ]
      })
    },
    {
      # Not the average: a few slow requests disappear in it. Half of all requests are faster than p50,
      # and 95 of 100 are faster than p95.
      type = "metric", x = 8, y = 2, width = 8, height = 6
      properties = merge(local.graph, {
        title = "How long a request takes"
        yAxis = { left = { min = 0, label = "ms", showUnits = false } }
        metrics = [
          ["AWS/ApiGateway", "Latency", "ApiId", var.api_id, { stat = "p50", label = "p50" }],
          ["...", { stat = "p95", label = "p95" }],
        ]
      })
    },
    {
      # Lambda makes one copy of the function for each request at the same time. When it may not make another,
      # it turns the request away. No code of ours runs then, so the tables below, which read the app's log, say
      # nothing about it.
      type = "metric", x = 16, y = 2, width = 8, height = 6
      properties = merge(local.graph, {
        title = "Copies at work, and requests turned away"
        yAxis = { left = { min = 0 } }
        metrics = [
          ["AWS/Lambda", "ConcurrentExecutions", "FunctionName", var.function_name, { stat = "Maximum", label = "Copies", color = "#1f77b4" }],
          [".", "Throttles", ".", ".", { stat = "Sum", label = "Turned away", color = "#d62728" }],
        ]
      })
    },
    {
      # An exception often wraps the one that matters, which then comes after "--->". A function that
      # runs out of time writes no exception, but Lambda's own report says so.
      type = "log", x = 0, y = 8, width = 24, height = 7
      properties = {
        title  = "Latest errors"
        region = local.region
        view   = "table"
        query  = <<-EOT
          SOURCE '${var.function_log_group}'
          | filter LogLevel in ["Error", "Critical"] or record.status in ["error", "timeout"]
          | parse Exception /^(?<problem>[^\n]+)/
          | parse Exception /---> (?<cause>[^\n]+)/
          | sort @timestamp desc
          | limit 20
          | display @timestamp, coalesce(cause, problem, Message, concat("Lambda: ", record.status)) as error, Scopes.0.RequestPath as path, Scopes.0.RequestId as requestId
        EOT
      }
    },
    {
      # What each customer went through, the newest session first. Lines from visitors who are not signed
      # in have no customer, so the filter leaves them out. ANY_CUSTOMER is what the box at the top of the
      # page replaces. See "variables" below.
      type = "log", x = 0, y = 15, width = 24, height = 9
      properties = {
        title  = "Customer sessions"
        region = local.region
        view   = "table"
        query  = <<-EOT
          SOURCE '${var.function_log_group}'
          | filter concat(Scopes.1.CustomerId, " ", Scopes.1.SessionId) like "ANY_CUSTOMER"
          | parse Exception /^(?<problem>[^\n]+)/
          | sort Scopes.1.SessionId desc, @timestamp desc
          | limit 200
          | display Scopes.1.SessionId as session, @timestamp, coalesce(problem, Message) as what, Scopes.0.RequestId as requestId
        EOT
      }
    },
    {
      # A cold start is a request that had to wait for a new copy of the function.
      type = "log", x = 0, y = 24, width = 12, height = 6
      properties = {
        title  = "Cold starts"
        region = local.region
        view   = "timeSeries"
        query  = <<-EOT
          SOURCE '${var.function_log_group}'
          | filter type = "platform.report"
          | stats count(*) as requests, count(record.metrics.initDurationMs) as coldStarts by bin(1h)
        EOT
      }
    },
  ]

  database = [
    {
      type = "log", x = 12, y = 24, width = 12, height = 6
      properties = {
        title  = "Orders"
        region = local.region
        view   = "bar"
        query  = <<-EOT
          SOURCE '${var.function_log_group}'
          | parse Message /^Order (?<outcome>placed|repeated|refused|cancelled): /
          | filter ispresent(outcome)
          | stats count(*) as orders by outcome
        EOT
      }
    },
    {
      type = "metric", x = 0, y = 30, width = 8, height = 6
      properties = merge(local.graph, {
        title   = "Database: processor"
        stat    = "Maximum"
        yAxis   = { left = { min = 0, max = 100, label = "%", showUnits = false } }
        metrics = [["AWS/RDS", "CPUUtilization", "DBInstanceIdentifier", var.database_identifier, { label = "In use" }]]
      })
    },
    {
      type = "metric", x = 8, y = 30, width = 8, height = 6
      properties = merge(local.graph, {
        title   = "Database: connections (about 100 fit)"
        stat    = "Maximum"
        yAxis   = { left = { min = 0 } }
        metrics = [["AWS/RDS", "DatabaseConnections", "DBInstanceIdentifier", var.database_identifier, { label = "Open" }]]
      })
    },
    {
      type = "metric", x = 16, y = 30, width = 8, height = 6
      properties = merge(local.graph, {
        title   = "Database: free space"
        stat    = "Minimum"
        yAxis   = { left = { min = 0 } }
        metrics = [["AWS/RDS", "FreeStorageSpace", "DBInstanceIdentifier", var.database_identifier, { label = "Free" }]]
      })
    },
  ]
}

resource "aws_cloudwatch_dashboard" "this" {
  dashboard_name = var.name

  # "inherit" keeps the period above when somebody looks at a whole week.
  dashboard_body = jsonencode({
    start          = "-PT8H"
    periodOverride = "inherit"

    # A box to type in. The page puts the text in place of ANY_CUSTOMER, wherever that is above. Every
    # session has a "-" in its ID, so without a customer it shows them all.
    variables = [{
      type         = "pattern"
      pattern      = "ANY_CUSTOMER"
      inputType    = "input"
      id           = "customer"
      label        = "Customer or session ID"
      defaultValue = "-"
      visible      = true
    }]

    widgets = concat(
      [for widget in local.alarms : widget if length(var.alarm_arns) > 0],
      local.api,
      [for widget in local.database : widget if var.database_identifier != null],
    )
  })
}
