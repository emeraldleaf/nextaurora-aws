variable "name" {
  description = "Name of the instance and its subnet group."
  type        = string
}

variable "subnet_ids" {
  description = "Private subnets in at least two zones."
  type        = list(string)
}

variable "security_group_ids" {
  description = "Groups that decide who can connect."
  type        = list(string)
}
