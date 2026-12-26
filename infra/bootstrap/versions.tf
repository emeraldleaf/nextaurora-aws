# What has to exist before CI can deploy anything: the state bucket, GitHub's sign-in, and its roles.
# Applied by hand, and rarely. ../app holds the application itself.

terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }

  # A brand new setup needs local state for its first apply, because the bucket does not exist yet.
  # Comment this block out until then. The README has the steps.
  backend "s3" {
    key          = "bootstrap/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region              = var.region
  allowed_account_ids = [var.account_id]

  default_tags {
    tags = { project = "nextaurora", stack = "bootstrap" }
  }
}
