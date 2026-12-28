output "store_url" {
  description = "Public address of the store."
  value       = module.storefront.url
}

output "store_bucket" {
  description = "Where the deployment uploads the store's pages."
  value       = module.storefront.bucket
}

output "store_config" {
  description = "What the store needs to know to sign people in. The deployment uploads it as config.json. None of it is secret."
  value = jsonencode({
    clientId = module.sign_in.client_id
    issuer   = module.sign_in.issuer
    loginUrl = module.sign_in.login_url
  })
}

output "api_url" {
  description = "Public address of the API. Add /health to try it."
  value       = module.http_api.url
}

output "migrate_function" {
  description = "The function the deployment invokes to update the database. Empty while the database is off."
  value       = var.database_enabled ? module.migrate_function[0].function_name : ""
}

output "dashboard_url" {
  description = "Requests, errors, speed, orders and the database on one page. It needs a sign-in to AWS."
  value       = module.dashboard.url
}
