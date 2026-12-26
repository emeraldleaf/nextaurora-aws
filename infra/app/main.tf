locals {
  publish_dir = "${path.root}/../../artifacts/api"

  # What a function needs to use the database. Both functions run the same code, so they get the same.
  database_access = {
    environment = var.database_enabled ? {
      Database__Host      = module.database[0].host
      Database__SecretArn = module.database[0].secret_arn
    } : {}

    vpc = var.database_enabled ? {
      subnet_ids         = module.network[0].private_subnet_ids
      security_group_ids = [module.network[0].lambda_security_group_id]
    } : null
  }

  # infra/bootstrap creates it, where CI cannot change it.
  function_boundary_arn = "arn:aws:iam::${var.account_id}:policy/nextaurora-fn-boundary"

  api_routes = concat(["GET /health"], var.database_enabled ? [
    "GET /api/v1/products",
    "GET /api/v1/products/{id}",
    "GET /api/v1/products/search",
  ] : [])
}

# The whole API is one function. API Gateway decides which routes reach it.
module "api_function" {
  source = "./modules/lambda_function"

  name            = "api"
  handler         = "NextAurora.Api"
  publish_dir     = local.publish_dir
  policy_template = "${path.root}/policies/fn-api.json.tftpl"
  policy_values   = { db_secret_arn = one(module.database[*].secret_arn) }

  permissions_boundary_arn = local.function_boundary_arn

  environment = local.database_access.environment
  vpc         = local.database_access.vpc

  # Each copy keeps up to two database connections, and the small instance accepts roughly 100.
  # A new account is limited to about 10 copies in all, so this matters once AWS raises that.
  max_concurrency = var.database_enabled ? var.api_max_concurrency : null
}

# The same package with a different entry point. The deployment invokes it after each apply.
module "migrate_function" {
  source = "./modules/lambda_function"
  count  = var.database_enabled ? 1 : 0

  name            = "migrate"
  handler         = "NextAurora.Api::NextAurora.Api.MigrateFunction::HandleAsync"
  publish_dir     = local.publish_dir
  policy_template = "${path.root}/policies/fn-migrate.json.tftpl"
  policy_values   = { db_secret_arn = module.database[0].secret_arn }

  permissions_boundary_arn = local.function_boundary_arn

  environment     = local.database_access.environment
  vpc             = local.database_access.vpc
  timeout_seconds = 120
}

module "network" {
  source = "./modules/network"
  count  = var.database_enabled ? 1 : 0

  name = "nextaurora"
}

module "database" {
  source = "./modules/database"
  count  = var.database_enabled ? 1 : 0

  name               = "nextaurora"
  subnet_ids         = module.network[0].private_subnet_ids
  security_group_ids = [module.network[0].database_security_group_id]
}

module "http_api" {
  source = "./modules/http_api"

  name = "nextaurora"

  routes = {
    for route in local.api_routes : route => {
      function_name = module.api_function.function_name
      invoke_arn    = module.api_function.invoke_arn
    }
  }
}

module "alarm" {
  source = "./modules/alarm"
  # Only whether an address was given is made public here, not the address.
  count = nonsensitive(var.alarm_email != "") ? 1 : 0

  name   = "nextaurora"
  api_id = module.http_api.id
  email  = var.alarm_email
}
