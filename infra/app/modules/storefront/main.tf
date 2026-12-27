# The store: web pages in a private bucket, and CloudFront in front of them.
#
#   https://...cloudfront.net/        -> the bucket
#   https://...cloudfront.net/api/... -> API Gateway
#
# CloudFront is AWS's network of servers around the world. It gives the store HTTPS, keeps copies of
# the pages close to visitors, and absorbs common network floods at no extra cost.
#
# Pages and API share one address on purpose. The browser then sees a single site, so the API needs
# no CORS settings, which would otherwise have to list who may call it.

# Terraform creates the bucket. The deployment uploads the pages, because they change with the code.
resource "aws_s3_bucket" "this" { # NOSONAR: no access logs, for the reason at CKV_AWS_18.
  #checkov:skip=CKV_AWS_18:The bucket only answers CloudFront, and its files are public pages.
  #checkov:skip=CKV_AWS_21:Git has every version of the pages. A deployment puts any of them back.
  #checkov:skip=CKV_AWS_144:The pages can be rebuilt from Git at any time.
  #checkov:skip=CKV_AWS_145:S3 already encrypts every file with its own key, and these files are public.
  #checkov:skip=CKV2_AWS_61:Files from old builds add up to less than a cent a month.
  #checkov:skip=CKV2_AWS_62:Nothing needs to react when a page changes.
  bucket = var.bucket_name

  # Deleting the bucket may delete its files too, since a build makes them again.
  force_destroy = true
}

# Nobody reaches the bucket directly, and no later policy can open it to the public by mistake.
resource "aws_s3_bucket_public_access_block" "this" {
  bucket = aws_s3_bucket.this.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# CloudFront signs its requests to the bucket, so S3 can tell them apart from everyone else's.
resource "aws_cloudfront_origin_access_control" "this" {
  name                              = var.name
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# The only permission on the bucket: this one distribution may read files. The condition matters,
# because without it any CloudFront distribution, in anyone's account, could read them.
data "aws_iam_policy_document" "bucket" {
  statement {
    sid       = "LetCloudFrontRead"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.this.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.this.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = data.aws_iam_policy_document.bucket.json

  # S3 refuses two changes to a bucket's access settings at the same moment.
  depends_on = [aws_s3_bucket_public_access_block.this]
}

# Headers that tell the browser what to refuse. CloudFront adds them to every answer.
resource "aws_cloudfront_response_headers_policy" "this" {
  #checkov:skip=CKV_AWS_259:It asks for the browsers' preload list, which is for a domain of our own.
  name = var.name

  security_headers_config {
    # Scripts and styles may only come from this site. If somebody ever manages to put their own script
    # into a page, the browser does not run it. Pages may only send data here and to the sign-in pages.
    content_security_policy {
      content_security_policy = "default-src 'self'; connect-src 'self' ${var.login_url}; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"
      override                = true
    }

    # Always HTTPS, for the next year, even when a link says http.
    strict_transport_security {
      access_control_max_age_sec = 31536000
      override                   = true
    }

    # Trust the stated file type and never guess another.
    content_type_options {
      override = true
    }

    # Other sites learn which site a visitor came from, but not which page.
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
  }
}

locals {
  # AWS keeps ready-made policies under fixed IDs, the same in every account.
  # https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html
  managed_policies = {
    caching_optimized             = "658327ea-f89d-4fab-a63d-7e88639e58f6"
    caching_disabled              = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    all_viewer_except_host_header = "b689b0a8-53d0-40ab-baf2-68738e2966ac"
  }
}

# A few lines of code that run on CloudFront's own servers. It is not used for /api: CloudFront's
# built-in error pages cover the whole site, so they would also replace the API's own errors.
resource "aws_cloudfront_function" "pages" {
  name    = "${var.name}-pages"
  comment = "Sends addresses without a file name to the store's one page"
  runtime = "cloudfront-js-2.0"
  code    = file("${path.module}/pages.js")
}

resource "aws_cloudfront_distribution" "this" { # NOSONAR: no access logs, for the reason at CKV_AWS_86.
  #checkov:skip=CKV_AWS_68:A web firewall costs about $7 a month. Until then, API Gateway limits requests, and Cognito slows down guessing and asks for a second step.
  #checkov:skip=CKV2_AWS_47:Log4j is a Java library. This is .NET.
  #checkov:skip=CKV_AWS_86:API Gateway already logs every API request. The rest is public pages, and these logs would hold visitors' IP addresses.
  #checkov:skip=CKV_AWS_174:CloudFront's own certificate does not let us choose. A domain of our own would.
  #checkov:skip=CKV2_AWS_42:There is no domain of our own yet, so CloudFront's certificate is the right one.
  #checkov:skip=CKV_AWS_310:A second copy of the store would need a second region.
  #checkov:skip=CKV_AWS_374:The store is open to every country.
  comment             = "NextAurora store"
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2and3"
  default_root_object = "index.html"

  # Serves from North America, Europe and Israel only, the cheapest choice. Others can still visit.
  price_class = "PriceClass_100"

  origin {
    origin_id                = "pages"
    domain_name              = aws_s3_bucket.this.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.this.id
  }

  origin {
    origin_id   = "api"
    domain_name = var.api_domain

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  # Everything that no other rule matches: the pages. How long a copy is kept comes from the
  # Cache-Control header that the deployment puts on each file.
  default_cache_behavior {
    target_origin_id           = "pages"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = local.managed_policies.caching_optimized
    response_headers_policy_id = aws_cloudfront_response_headers_policy.this.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.pages.arn
    }
  }

  # The API is never cached, so stock and prices are always current, and one customer's orders never
  # reach another. API Gateway finds the API by its host name, which is why every header is passed on
  # except Host. That includes Authorization, which holds the token. CloudFront offers either reading
  # only or all seven methods. API Gateway still refuses what is not one of its routes.
  ordered_cache_behavior {
    path_pattern               = "/api/*"
    target_origin_id           = "api"
    viewer_protocol_policy     = "https-only"
    allowed_methods            = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = local.managed_policies.caching_disabled
    origin_request_policy_id   = local.managed_policies.all_viewer_except_host_header
    response_headers_policy_id = aws_cloudfront_response_headers_policy.this.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}
