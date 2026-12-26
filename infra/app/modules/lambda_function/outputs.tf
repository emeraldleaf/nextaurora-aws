output "function_name" {
  description = "Full name of the function."
  value       = aws_lambda_function.this.function_name
}

output "invoke_arn" {
  description = "The form of the ARN that API Gateway needs."
  value       = aws_lambda_function.this.invoke_arn
}
