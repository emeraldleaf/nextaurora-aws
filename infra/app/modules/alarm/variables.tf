variable "name" {
  description = "Prefix for the alarm and its topic."
  type        = string
}

variable "api_id" {
  description = "The HTTP API to watch."
  type        = string
}

variable "database_identifier" {
  description = "The database to watch, or null while there is none."
  type        = string
  default     = null
}

variable "dashboard_url" {
  description = "Where the email sends people to find out more."
  type        = string
}

variable "email" {
  description = "Who hears about it."
  type        = string
  sensitive   = true
}
