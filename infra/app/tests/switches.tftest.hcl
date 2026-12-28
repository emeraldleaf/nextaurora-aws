# The whole application, through every position of its two switches. It reads the real policy
# files, so it fails until they are written, and it also checks that they are valid JSON
# with the database on and off.
mock_provider "aws" {
  source = "./tests/mocks"
}

mock_provider "archive" {}

# Both switches are set here, so the tests do not depend on their defaults.
variables {
  account_id       = "111122223333"
  database_enabled = false
  alarm_email      = ""
}

run "everything_off" {
  assert {
    condition     = length(module.network) + length(module.database) + length(module.migrate_function) + length(module.alarm) == 0
    error_message = "Something that costs money, or needs an address, exists with both switches off."
  }

  assert {
    condition     = length(jsondecode(module.dashboard.body).widgets) == 6
    error_message = "The dashboard shows a database or an alarm that does not exist."
  }

  assert {
    condition     = keys(local.api_routes) == ["GET /health", "POST /api/v1/session-events"]
    error_message = "Only these two work without a database."
  }

  assert {
    condition     = output.migrate_function == ""
    error_message = "The deployment would try to invoke a function that does not exist."
  }

  assert {
    condition     = output.api_url == "https://mock.execute-api.us-east-1.amazonaws.com"
    error_message = "A slash at the end would make the deployment call //health."
  }

  assert {
    condition     = output.store_url == "https://mock.cloudfront.net"
    error_message = "The store must stay up with everything else off."
  }
}

run "database_on" {
  variables {
    database_enabled = true
  }

  assert {
    condition     = local.database_access.api.Database__Host == "mock.us-east-1.rds.amazonaws.com" && length(local.database_access.vpc.subnet_ids) == 2
    error_message = "The functions cannot find or reach the database."
  }

  # Only the migrations set the password of the API's user. Without this they stop, and so does the deployment.
  assert {
    condition     = module.migrate_function[0].settings.environment["Database__ApiSecret"] == "nextaurora-api-database" && strcontains(module.migrate_function[0].settings.policy, module.database[0].api_secret_arn)
    error_message = "The migrations cannot read the password for the API's own user."
  }

  # The API must not be able to sign in as the owner of the tables, whatever goes wrong in it.
  assert {
    condition = (
      module.api_function.settings.environment["Database__User"] == "nextaurora_api" &&
      module.api_function.settings.environment["Database__SecretArn"] == module.database[0].api_secret_arn &&
      strcontains(module.api_function.settings.policy, module.database[0].api_secret_arn) &&
      !strcontains(module.api_function.settings.policy, "\"${module.database[0].secret_arn}\"")
    )
    error_message = "The API signs in as the owner of the tables, or may read that password."
  }

  assert {
    condition     = length(local.api_routes) == 8
    error_message = "The product or order routes are missing."
  }

  assert {
    condition     = output.migrate_function == "nextaurora-migrate"
    error_message = "The deployment would skip the migrations."
  }

  assert {
    condition     = alltrue([for route, signed_in in local.api_routes : signed_in == can(regex("/(orders|session-events)", route))])
    error_message = "Orders and session events are for signed-in customers only, and the catalog is for everyone."
  }

  assert {
    condition = jsondecode(output.store_config) == {
      clientId = module.sign_in.client_id
      issuer   = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_mock"
      loginUrl = module.sign_in.login_url
    }
    error_message = "The store would not know where to sign people in."
  }
}

run "database_off_again" {
  assert {
    condition     = length(module.database) == 0 && local.database_access.vpc == null && length(local.database_access.api) == 0
    error_message = "The API still points at a deleted database."
  }
}

run "alarm_on" {
  variables {
    alarm_email = "someone@example.com"
  }

  assert {
    condition     = length(module.alarm) == 1 && length(module.alarm[0].arns) == 1
    error_message = "An address was given, but there is no alarm, or one for a database that does not exist."
  }
}

run "tracing_off" {
  variables {
    tracing_enabled = false
  }

  assert {
    condition     = !strcontains(module.api_function.settings.policy, "xray:") && !contains(keys(module.api_function.settings.environment), "Tracing__Enabled") && module.api_function.settings.tracing == "PassThrough"
    error_message = "Part of tracing is still on."
  }
}

run "tracing_on" {
  variables {
    tracing_enabled = true
  }

  # Without any one of the three, there are no traces, and nothing says why.
  assert {
    condition     = strcontains(module.api_function.settings.policy, "xray:PutTraceSegments") && module.api_function.settings.environment["Tracing__Enabled"] == "true" && module.api_function.settings.tracing == "Active"
    error_message = "Part of tracing is missing."
  }
}

run "a_wrong_account_id_is_refused" {
  command = plan

  variables {
    account_id = ""
  }

  expect_failures = [var.account_id]
}
