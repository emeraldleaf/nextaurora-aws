# The whole application: what runs, what it may touch, and how a request reaches it.
#
#   browser -> CloudFront   -> S3 bucket with the pages
#              (storefront) -> API Gateway -> Lambda function -> PostgreSQL
#                              (http_api)     (api_function)     (database, in the private network)
#
# This file only connects the modules to each other. Each folder in ./modules explains its own part.
# GitHub Actions applies this folder on every push to main. The roles it uses to do that come from
# ../bootstrap, which is applied by hand, so a deployment cannot give itself more access.
#
# How this file works:
#   - "resource" is something to create and keep matching this code. "data" only looks something up.
#   - The order of the blocks does not matter. When one block mentions another, such as
#     module.database[0].host, Terraform creates the mentioned one first.
#   - "count = condition ? 1 : 0" is an on/off switch. It turns the module into a list of one or
#     none, which is why the code says module.database[0].
#   - "for_each" makes one copy per entry of a map, and names each copy by its key.
#   - An ARN is the full, unique name of something in AWS. Policies use ARNs to say what they cover.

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

  # The routes that exist. Product routes need the database, so they come and go with it.
  api_routes = concat(["GET /health"], var.database_enabled ? [
    "GET /api/v1/products",
    "GET /api/v1/products/{id}",
    "GET /api/v1/products/search",
  ] : [])
}

# The whole API is one function. API Gateway decides which routes reach it.
# One function for each endpoint is the other common choice. Here it would mean more to deploy and
# more cold starts, for code that all belongs to one app and one database.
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

  # A new copy spends its first product request compiling and setting up, which needs processor time.
  # Lambda gives processor time in proportion to memory. The app itself uses less than 200 MB.
  memory_mb = 1024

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

# The private network. It exists only for the database: without one, the function runs outside any
# network of ours, which is simpler and costs nothing.
module "network" {
  source = "./modules/network"
  count  = var.database_enabled ? 1 : 0

  name = "nextaurora"
}

# PostgreSQL. It accepts connections from the functions' security group and from nowhere else.
module "database" {
  source = "./modules/database"
  count  = var.database_enabled ? 1 : 0

  name               = "nextaurora"
  subnet_ids         = module.network[0].private_subnet_ids
  security_group_ids = [module.network[0].database_security_group_id]
}

# The public front door. Every route goes to the same function, so the map repeats it per route.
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

# The store that visitors see. It costs next to nothing without visitors, so it has no switch: with
# the database off, the page still loads and says that it could not get the products.
module "storefront" {
  source = "./modules/storefront"

  name = "nextaurora-store"
  # Bucket names are shared by all of AWS, so the account ID makes this one unique.
  bucket_name = "nextaurora-store-${var.account_id}"
  api_domain  = trimprefix(module.http_api.url, "https://")
}

# Emails the owner when the API fails. Off until an address is given.
module "alarm" {
  source = "./modules/alarm"
  # Only whether an address was given is made public here, not the address.
  count = nonsensitive(var.alarm_email != "") ? 1 : 0

  name   = "nextaurora"
  api_id = module.http_api.id
  email  = var.alarm_email
}
