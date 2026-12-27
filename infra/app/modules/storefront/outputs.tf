output "url" {
  description = "Public address of the store, without a slash at the end."
  value       = "https://${aws_cloudfront_distribution.this.domain_name}"
}

output "bucket" {
  description = "Where the deployment uploads the pages."
  value       = aws_s3_bucket.this.id
}
