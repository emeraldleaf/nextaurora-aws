variable "name" {
  description = "Name of the CloudFront settings."
  type        = string
}

variable "bucket_name" {
  description = "Name of the bucket for the pages. No other bucket in AWS may have the same name."
  type        = string
}

variable "api_domain" {
  description = "Host name of the API, without https:// or a path."
  type        = string
}
