# The bucket that holds Terraform's state: its record of everything it created.
#
# The state is worth protecting twice over. Losing it means Terraform no longer knows what it owns.
# Leaking it means showing every setting, including values that Terraform hides from its output.
# So the bucket keeps old versions, encrypts, and refuses public access, and Terraform refuses to
# delete it.

resource "aws_s3_bucket" "state" {
  #checkov:skip=CKV_AWS_18:Two CI roles and the owner are the only users.
  #checkov:skip=CKV_AWS_144:Versioning covers mistakes. A lost region would take the application too.
  #checkov:skip=CKV_AWS_145:AWS's own key is enough here. A customer key costs $1 a month.
  #checkov:skip=CKV2_AWS_61:Old versions are the undo button, and state files are tiny.
  #checkov:skip=CKV2_AWS_62:Nothing needs to react when the state changes.
  bucket = var.state_bucket_name

  # Terraform stops with an error at any plan that would delete the bucket. This guards against our
  # own mistakes only: AWS does not know about it, and it goes away if this block is removed.
  lifecycle {
    prevent_destroy = true
  }
}

# Versioning is the undo button for a damaged state file.
resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id

  versioning_configuration {
    status = "Enabled"
  }
}

# Encrypted on disk with a key that S3 manages, at no extra cost.
resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# A safety net above every other setting: even a policy that makes the bucket public has no effect.
resource "aws_s3_bucket_public_access_block" "state" {
  bucket = aws_s3_bucket.state.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Refuses any request that does not use HTTPS. A deny beats every allow, so this holds for everyone.
data "aws_iam_policy_document" "state" {
  statement {
    sid       = "DenyUnencryptedConnections"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = data.aws_iam_policy_document.state.json

  # S3 refuses two changes to a bucket's access settings at the same moment.
  depends_on = [aws_s3_bucket_public_access_block.state]
}
