plugin "terraform" {
  enabled = true
  preset  = "all"
}

plugin "aws" {
  enabled = true
  version = "0.50.0"
  source  = "github.com/terraform-linters/tflint-ruleset-aws"
}

# Files here are named after what they hold, and an empty outputs.tf says nothing.
rule "terraform_standard_module_structure" {
  enabled = false
}
