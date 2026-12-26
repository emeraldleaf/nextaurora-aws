output "url" {
  description = "Public address, without a slash at the end."
  value       = trimsuffix(aws_apigatewayv2_stage.default.invoke_url, "/")
}

output "id" {
  description = "API Gateway's ID for the API. Its metrics are filed under this."
  value       = aws_apigatewayv2_api.this.id
}
