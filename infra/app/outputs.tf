output "api_url" {
  description = "Public address of the API. Add /health to try it."
  value       = module.http_api.url
}

output "migrate_function" {
  description = "The function the deployment invokes to update the database. Empty while the database is off."
  value       = var.database_enabled ? module.migrate_function[0].function_name : ""
}
