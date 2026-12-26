variable "region" {
  type    = string
  default = "us-east-1"
}

variable "database_enabled" {
  description = "Creates the network, the database and the Secrets Manager endpoint, about $29 a month. Turning it off deletes them, and the data."
  type        = bool
  default     = false
}
