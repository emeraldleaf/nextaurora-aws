# Which versions to use, where Terraform keeps its record, and which AWS account it may change.

terraform {
  required_version = ">= 1.11"

  # Providers are the plugins that talk to AWS. "~> 6.75" accepts 6.75 and later 6.x releases, but
  # not 7.0, which may break things. .terraform.lock.hcl then pins the exact version, so your
  # machine and CI run the same one.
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

  # Terraform's state is its record of what it created. Without it, the next run would try to create
  # everything again. It lives in S3 so that every CI run starts from the same record, and
  # use_lockfile stops two runs from changing it at once.
  # The bucket and region come from -backend-config, so they stay out of the public repo.
  backend "s3" {
    key          = "app/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  # Stops the run if the credentials belong to another account, before anything is changed there.
  allowed_account_ids = [var.account_id]

  # Put on everything that can carry a tag, so costs and leftovers can be traced back to this folder.
  default_tags {
    tags = { project = "nextaurora", stack = "app" }
  }
}
