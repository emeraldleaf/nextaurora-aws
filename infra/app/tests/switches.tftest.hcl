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
    condition     = length(local.api_routes) == 1 && local.api_routes[0] == "GET /health"
    error_message = "Only /health works without a database."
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
    condition     = local.database_access.environment.Database__Host == "mock.us-east-1.rds.amazonaws.com" && length(local.database_access.vpc.subnet_ids) == 2
    error_message = "The functions cannot find or reach the database."
  }

  assert {
    condition     = length(local.api_routes) == 4
    error_message = "The product routes are missing."
  }

  assert {
    condition     = output.migrate_function == "nextaurora-migrate"
    error_message = "The deployment would skip the migrations."
  }
}

run "database_off_again" {
  assert {
    condition     = length(module.database) == 0 && local.database_access.vpc == null && length(local.database_access.environment) == 0
    error_message = "The API still points at a deleted database."
  }
}

run "alarm_on" {
  variables {
    alarm_email = "someone@example.com"
  }

  assert {
    condition     = length(module.alarm) == 1
    error_message = "An address was given, but there is no alarm."
  }
}

run "a_wrong_account_id_is_refused" {
  command = plan

  variables {
    account_id = ""
  }

  expect_failures = [var.account_id]
}
