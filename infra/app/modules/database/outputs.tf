output "secret_arn" {
  description = "The secret RDS manages, for the user that owns the tables. It holds the username and password, but not the host."
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}

# From the version and not from the secret, so that whoever uses it waits until there is a password in it.
output "api_secret_arn" {
  description = "The secret with the username and password of the API's own user."
  value       = aws_secretsmanager_secret_version.api.secret_arn
}

output "api_secret_name" {
  description = "The name of that secret. AWS takes it in place of the ARN, and Terraform knows it before the secret exists."
  value       = aws_secretsmanager_secret.api.name
}

output "host" {
  description = "Host name to connect to. The database's certificate is issued for this name."
  value       = aws_db_instance.this.address
}

output "identifier" {
  description = "The database's name in AWS. Its metrics are filed under this."
  value       = aws_db_instance.this.identifier
}
