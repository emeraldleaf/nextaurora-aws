variable "region" {
  description = "AWS region for everything in this folder."
  type        = string
  default     = "us-east-1"
}

variable "state_bucket_name" {
  description = "Globally unique name for the Terraform state bucket."
  type        = string
}

# GitHub puts numeric IDs in the OIDC subject of any repo created after July 15, 2026.
# Get both with: gh api repos/OWNER/REPO --jq '.owner.id, .id'
variable "github_owner" {
  description = "User or organization that owns the repository."
  type        = string
}

variable "github_owner_id" {
  description = "Numeric ID of that owner."
  type        = number
}

variable "github_repo" {
  description = "Repository name, without the owner."
  type        = string
}

variable "github_repo_id" {
  description = "Numeric ID of the repository."
  type        = number
}

variable "account_id" {
  description = "The AWS account to deploy to. Terraform stops if the credentials belong to any other."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Set account_id to the 12-digit AWS account ID."
  }
}
