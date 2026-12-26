variable "name" {
  description = "Name of the API."
  type        = string
}

variable "routes" {
  description = "Route key, such as \"GET /health\", to the function that serves it."
  type = map(object({
    function_name = string
    invoke_arn    = string
  }))
}
