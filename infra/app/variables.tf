variable "region" {
  type    = string
  default = "us-east-1"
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
