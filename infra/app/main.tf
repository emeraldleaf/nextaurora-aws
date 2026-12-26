# The whole application is one function. API Gateway decides which routes reach it.
module "api_function" {
  source = "./modules/lambda_function"

  name            = "api"
  handler         = "NextAurora.Api"
  publish_dir     = "${path.root}/../../artifacts/api"
  policy_template = "${path.root}/policies/fn-api.json.tftpl"
  policy_values   = { db_secret_arn = one(module.database[*].secret_arn) }

  vpc = var.database_enabled ? {
    subnet_ids         = module.network[0].private_subnet_ids
    security_group_ids = [module.network[0].lambda_security_group_id]
  } : null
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

  # The product routes join this list once the app can sign in to the database.
  routes = {
    "GET /health" = {
      function_name = module.api_function.function_name
      invoke_arn    = module.api_function.invoke_arn
    }
  }
}
