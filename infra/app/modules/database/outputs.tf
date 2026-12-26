output "secret_arn" {
  description = "The secret RDS manages. It holds the username and password, but not the host."
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}
