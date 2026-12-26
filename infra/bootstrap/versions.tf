terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }

  # The first apply uses local state, because the bucket does not exist yet.
  # After it succeeds, uncomment this and run the migrate command in the README.
  # backend "s3" {
  #   key          = "bootstrap/terraform.tfstate"
  #   encrypt      = true
  #   use_lockfile = true
  # }
}

provider "aws" {
  region              = var.region
  allowed_account_ids = [var.account_id]

  default_tags {
    tags = { project = "nextaurora", stack = "bootstrap" }
  }
}
