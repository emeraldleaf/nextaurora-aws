terraform {
  required_version = ">= 1.11"

  required_providers {
    # Only a module uses it. The upper limit on its version belongs here, in the root.
    # tflint-ignore: terraform_unused_required_providers
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }

  # The bucket and region come from -backend-config, so they stay out of the public repo.
  backend "s3" {
    key          = "app/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region              = var.region
  allowed_account_ids = [var.account_id]

  default_tags {
    tags = { project = "nextaurora", stack = "app" }
  }
}
