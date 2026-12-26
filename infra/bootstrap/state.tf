resource "aws_s3_bucket" "state" {
  #checkov:skip=CKV_AWS_18:Two CI roles and the owner are the only users.
  #checkov:skip=CKV_AWS_144:Versioning covers mistakes. A lost region would take the application too.
  #checkov:skip=CKV_AWS_145:AWS's own key is enough here. A customer key costs $1 a month.
  #checkov:skip=CKV2_AWS_61:Old versions are the undo button, and state files are tiny.
  #checkov:skip=CKV2_AWS_62:Nothing needs to react when the state changes.
  bucket = var.state_bucket_name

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

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket = aws_s3_bucket.state.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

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
