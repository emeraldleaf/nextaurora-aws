variable "region" {
  type    = string
  default = "us-east-1"
}

variable "state_bucket_name" {
  description = "Globally unique name for the Terraform state bucket."
  type        = string
}

# GitHub puts numeric IDs in the OIDC subject of any repo created after July 15, 2026.
# Get both with: gh api repos/OWNER/REPO --jq '.owner.id, .id'
variable "github_owner" {
  type = string
}

variable "github_owner_id" {
  type = number
}

variable "github_repo" {
  type = string
}

variable "github_repo_id" {
  type = number
}
