# Customer accounts and the pages to sign in on, run by Amazon Cognito.
#
#   store -> Cognito's sign-in page: email, password, code from an authenticator app
#         <- a one-time code, which the store trades for a token
#   store -> API, with the token -> API Gateway checks it (see ../http_api)
#
# Our code never sees a password. Cognito stores it, slows down guessing, confirms the email address
# and sets up the authenticator app. It is free for the first 10,000 customers a month.

data "aws_region" "current" {}

# The customers.
resource "aws_cognito_user_pool" "this" {
  name = var.name

  # The plan with the newer sign-in pages. The free amount is the same as on the cheaper one.
  user_pool_tier = "ESSENTIALS"

  # Customers sign in with their email address, in any mix of capitals. Cognito gives each one a
  # permanent ID as well, called "sub". Orders use that, because an address can change.
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  # A new address counts only after its owner has confirmed it. Otherwise somebody could take over an
  # account by typing in an address of their own.
  user_attribute_update_settings {
    attributes_require_verification_before_update = ["email"]
  }

  # A second step for everyone: a code from an authenticator app. "ON" also makes the sign-in page show
  # new customers how to set it up. With "OPTIONAL" we would have to build that page ourselves. Somebody
  # who leaves at that point has an account already. The next time, they sign in with their password, and
  # the setup is shown again. There are no codes by text message, which can be intercepted and cost money.
  mfa_configuration = "ON"

  software_token_mfa_configuration {
    enabled = true
  }

  # Length does more against guessing than forced symbols, which people add in predictable places.
  password_policy {
    minimum_length                   = 12
    require_lowercase                = false
    require_numbers                  = false
    require_symbols                  = false
    require_uppercase                = false
    temporary_password_validity_days = 7
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  # Turn this on before the first real customer. It makes AWS refuse to delete the accounts.
  deletion_protection = "INACTIVE"
}

# The address of the sign-in pages: https://PREFIX.auth.REGION.amazoncognito.com
resource "aws_cognito_user_pool_domain" "this" {
  domain       = var.domain_prefix
  user_pool_id = aws_cognito_user_pool.this.id

  # 2 is the current design of the pages. 1 is the old one.
  managed_login_version = 2
}

# The store, as Cognito knows it.
resource "aws_cognito_user_pool_client" "store" {
  name         = "store"
  user_pool_id = aws_cognito_user_pool.this.id

  # A secret inside a web page is no secret. The store proves itself with PKCE instead: it makes up a
  # random value for each sign-in, and only the page that started the sign-in can finish it.
  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["email", "openid"]
  supported_identity_providers         = ["COGNITO"]

  # Cognito sends people back to these exact addresses only, so a forged link cannot send a sign-in to
  # another site.
  callback_urls = [var.store_url]
  logout_urls   = [var.store_url]

  # Leaves out the ways to send a password straight to Cognito's API. That leaves the sign-in page.
  explicit_auth_flows = ["ALLOW_REFRESH_TOKEN_AUTH"]

  # A failed sign-in does not tell a stranger whether the email address has an account.
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true

  # API Gateway cannot take a token back, so a stolen one works until it runs out. The store quietly
  # asks for a new one every 14 minutes, for up to 8 hours.
  access_token_validity  = 15
  id_token_validity      = 15
  refresh_token_validity = 8

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "hours"
  }
}

# The newer pages do not open without a style. This one is Cognito's own.
resource "aws_cognito_managed_login_branding" "store" {
  user_pool_id                = aws_cognito_user_pool.this.id
  client_id                   = aws_cognito_user_pool_client.store.id
  use_cognito_provided_values = true
}
