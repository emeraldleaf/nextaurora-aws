variable "name" {
  description = "Name of the dashboard."
  type        = string
}

variable "api_id" {
  description = "The HTTP API to show."
  type        = string
}

variable "function_name" {
  description = "The API's function."
  type        = string
}

variable "function_log_group" {
  description = "Where the API's function writes its log."
  type        = string
}

variable "database_identifier" {
  description = "The database to show, or null while there is none. Orders need it, so they are shown with it."
  type        = string
  default     = null
}

variable "alarm_arns" {
  description = "The alarms to show at the top. May be empty."
  type        = list(string)
  default     = []
}
