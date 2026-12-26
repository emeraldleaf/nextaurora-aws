output "private_subnet_ids" {
  description = "Two subnets in two zones, with no route to the internet."
  value       = aws_subnet.private[*].id
}

output "lambda_security_group_id" {
  description = "For functions. The only group the database and the endpoint accept."
  value       = aws_security_group.lambda.id
}

output "database_security_group_id" {
  description = "For the database. Admits the functions on 5432."
  value       = aws_security_group.database.id
}
