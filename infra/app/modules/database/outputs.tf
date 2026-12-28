output "secret_arn" {
  description = "The secret RDS manages. It holds the username and password, but not the host."
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}

output "host" {
  description = "Host name to connect to. The database's certificate is issued for this name."
  value       = aws_db_instance.this.address
}

output "identifier" {
  description = "The database's name in AWS. Its metrics are filed under this."
  value       = aws_db_instance.this.identifier
}
