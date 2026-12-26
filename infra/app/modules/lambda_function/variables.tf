variable "name" {
  description = "Short name. The function and its role become nextaurora-NAME and nextaurora-fn-NAME."
  type        = string
}

variable "handler" {
  description = "Assembly name for an ASP.NET Core app, or Assembly::Namespace.Class::Method for a single handler."
  type        = string
}

variable "publish_dir" {
  description = "Output folder of dotnet publish."
  type        = string
}

variable "policy_template" {
  description = "Path to the execution role's policy. Receives log_group_arn and policy_values."
  type        = string
}

variable "policy_values" {
  description = "More values for the policy template."
  type        = map(string)
  default     = {}
}

variable "vpc" {
  description = "Where to attach the function. Leave it null to keep the function outside any VPC."
  type = object({
    subnet_ids         = list(string)
    security_group_ids = list(string)
  })
  default = null
}

variable "memory_mb" {
  description = "CPU scales with memory, so more memory also shortens cold starts."
  type        = number
  default     = 512
}
