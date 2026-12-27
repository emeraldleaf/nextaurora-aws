variable "name" {
  description = "Name of the API."
  type        = string
}

variable "routes" {
  description = "Route key, such as \"GET /health\", to the function that serves it."
  type = map(object({
    function_name = string
    invoke_arn    = string
    # Whether only signed-in customers may call it.
    signed_in = bool
  }))
}

variable "token_issuer" {
  description = "Whose tokens to accept, as an https address."
  type        = string
}

variable "token_audience" {
  description = "Which app the tokens must be made for."
  type        = string
}
