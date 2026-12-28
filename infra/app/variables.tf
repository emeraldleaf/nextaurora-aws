variable "region" {
  description = "AWS region for everything in this folder."
  type        = string
  default     = "us-east-2"
}

variable "database_enabled" {
  description = "Creates the network, the database, the Secrets Manager endpoint, the migrate function, and the product and order routes, about $29 a month. Turning it off deletes them, and the data. Customer accounts stay."
  type        = bool
  default     = true
}

variable "api_max_concurrency" {
  description = "The most copies of the API that may run at once while the database is on, or null for no limit of its own. AWS refuses a limit unless 100 of the account's own limit stay unreserved. Set it to 20 once the account allows 120 or more."
  type        = number
  default     = null
}

variable "tracing_enabled" {
  description = "Sends timelines of requests to AWS X-Ray: one a second, and 5% of the others. AWS charges $5 for a million traces, after the first 100,000 a month. Turning it off changes nothing else."
  type        = bool
  default     = true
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
