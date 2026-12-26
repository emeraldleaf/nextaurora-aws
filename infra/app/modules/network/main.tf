locals {
  cidr_block = "10.0.0.0/16"
}

# No internet gateway and no NAT gateway: nothing in here can reach the internet, or be reached from it.
resource "aws_vpc" "this" {
  #checkov:skip=CKV2_AWS_11:Nothing here can reach the internet. Flow logs would mostly add cost.
  cidr_block = local.cidr_block

  # The endpoint's private DNS name needs both of these.
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = var.name }
}

# A VPC's default security group lets its members talk to each other. Declaring it with no
# rules empties it, so a resource left in it by mistake can reach nothing.
resource "aws_default_security_group" "this" {
  vpc_id = aws_vpc.this.id
}

data "aws_availability_zones" "available" {
  #checkov:skip=CKV_AWS_394:Only the first two names are used. A new zone sorts after them.
  state = "available"

  # Only zones that are on by default, not Local Zones. use1-az3 is the oldest zone in
  # us-east-1 and lacks some newer hardware, so it is skipped as a precaution.
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
  exclude_zone_ids = ["use1-az3"]
}

# RDS insists on subnets in two zones, even for a single-zone database.
resource "aws_subnet" "private" {
  count = 2

  vpc_id            = aws_vpc.this.id
  cidr_block        = cidrsubnet(local.cidr_block, 8, count.index)
  availability_zone = data.aws_availability_zones.available.names[count.index]

  tags = { Name = "${var.name}-private-${count.index + 1}" }

  # See the note on aws_security_group.lambda.
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_security_group" "lambda" {
  #checkov:skip=CKV2_AWS_5:Attached in another module, which Checkov does not follow.
  name_prefix = "${var.name}-lambda-"
  description = "Functions: out to the database and the endpoint, nothing in"
  vpc_id      = aws_vpc.this.id

  tags = { Name = "${var.name}-lambda" }

  # Turning the database off detaches the function from this group and deletes the group.
  # Terraform does the delete first unless told otherwise, and AWS refuses it while the
  # function is still attached.
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_security_group" "database" {
  #checkov:skip=CKV2_AWS_5:Attached in another module, which Checkov does not follow.
  name_prefix = "${var.name}-database-"
  description = "PostgreSQL: in from the functions only"
  vpc_id      = aws_vpc.this.id

  tags = { Name = "${var.name}-database" }
}

resource "aws_security_group" "endpoint" {
  name_prefix = "${var.name}-endpoint-"
  description = "VPC endpoints: in from the functions only"
  vpc_id      = aws_vpc.this.id

  tags = { Name = "${var.name}-endpoint" }
}

# Each hop is one rule out of the functions and one rule into the target.
locals {
  hops = {
    database = { port = 5432, security_group_id = aws_security_group.database.id }
    endpoint = { port = 443, security_group_id = aws_security_group.endpoint.id }
  }
}

resource "aws_vpc_security_group_egress_rule" "lambda" {
  for_each = local.hops

  security_group_id            = aws_security_group.lambda.id
  description                  = "To the ${each.key}"
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
  referenced_security_group_id = each.value.security_group_id
}

resource "aws_vpc_security_group_ingress_rule" "from_lambda" {
  for_each = local.hops

  security_group_id            = each.value.security_group_id
  description                  = "From the functions"
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
  referenced_security_group_id = aws_security_group.lambda.id
}

data "aws_region" "current" {}

# With no route to the internet, this is how a function reads the database password.
# Billed by the hour in each subnet, whether or not anything uses it.
resource "aws_vpc_endpoint" "secrets_manager" {
  vpc_id              = aws_vpc.this.id
  service_name        = "com.amazonaws.${data.aws_region.current.region}.secretsmanager"
  vpc_endpoint_type   = "Interface"
  private_dns_enabled = true
  subnet_ids          = aws_subnet.private[*].id
  security_group_ids  = [aws_security_group.endpoint.id]

  tags = { Name = "${var.name}-secretsmanager" }
}
