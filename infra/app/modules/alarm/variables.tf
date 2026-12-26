variable "name" {
  description = "Prefix for the alarm and its topic."
  type        = string
}

variable "api_id" {
  description = "The HTTP API to watch."
  type        = string
}

variable "email" {
  description = "Who hears about it."
  type        = string
  sensitive   = true
}
