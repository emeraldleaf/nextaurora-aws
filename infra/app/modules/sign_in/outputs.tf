output "issuer" {
  description = "Who signs the tokens. API Gateway finds the public keys to check them under this address."
  value       = "https://${aws_cognito_user_pool.this.endpoint}"
}

output "client_id" {
  description = "Cognito's ID for the store. It is public: every sign-in link contains it."
  value       = aws_cognito_user_pool_client.store.id
}

output "login_url" {
  description = "Address of the sign-in pages, without a slash at the end."
  value       = "https://${aws_cognito_user_pool_domain.this.domain}.auth.${data.aws_region.current.region}.amazoncognito.com"
}
