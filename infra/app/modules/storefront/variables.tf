variable "name" {
  description = "Name of the CloudFront settings."
  type        = string
}

variable "bucket_name" {
  description = "Name of the bucket for the pages. No other bucket in AWS may have the same name."
  type        = string
}

variable "login_url" {
  description = "Address of the sign-in pages. The store's pages may send requests there, and nowhere else outside the store."
  type        = string
}

variable "api_domain" {
  description = "Host name of the API, without https:// or a path."
  type        = string
}
