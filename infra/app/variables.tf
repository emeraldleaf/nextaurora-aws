variable "region" {
  description = "AWS region for everything in this folder."
  type        = string
  default     = "us-east-1"
}

variable "database_enabled" {
  description = "Creates the network, the database, the Secrets Manager endpoint, the migrate function and the product routes, about $29 a month. Turning it off deletes them, and the data."
  type        = bool
  default     = false
}

variable "api_max_concurrency" {
  description = "The most copies of the API that may run at once while the database is on. AWS refuses it unless 100 of the account's limit stay unreserved, so use null in an account with a limit below 120."
  type        = number
  default     = 20
}

variable "alarm_email" {
  description = "Who gets an email when the API fails. Empty means no alarm. It comes from a GitHub secret, because this repository is public."
  type        = string
  default     = ""
  sensitive   = true
}

variable "account_id" {
  description = "The AWS account to deploy to. Terraform stops if the credentials belong to any other."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Set account_id to the 12-digit AWS account ID. In CI it comes from the AWS_ACCOUNT_ID secret."
  }
}
