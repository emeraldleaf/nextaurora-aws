variable "name" {
  description = "Name of the user pool."
  type        = string
}

variable "domain_prefix" {
  description = "First part of the sign-in pages' address. No other user pool in the region may have the same one."
  type        = string
}

variable "store_url" {
  description = "Where Cognito sends people after they sign in or out. It must match to the last character, including the slash at the end."
  type        = string
}
