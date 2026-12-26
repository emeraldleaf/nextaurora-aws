# One small PostgreSQL instance. The choices suit a demo: the cheapest size, one zone, one day of
# backups. What is NOT relaxed is safety: it is private and encrypted, and nobody handles its password.
#
# The subnet group tells RDS where in the network it may place the instance.
resource "aws_db_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.subnet_ids
}

resource "aws_db_instance" "this" {
  #checkov:skip=CKV_AWS_118:Costs extra. The standard metrics are enough at this size.
  #checkov:skip=CKV_AWS_129:The API logs its own failed queries.
  #checkov:skip=CKV2_AWS_30:The API logs its own failed queries.
  #checkov:skip=CKV_AWS_157:A standby doubles the price, and this is demo data.
  #checkov:skip=CKV_AWS_161:AWS asks for 300 to 1000 MiB of spare memory for it, and this instance has 1 GB.
  #checkov:skip=CKV_AWS_293:The database_enabled switch must be able to delete it. See the note at the end.
  #checkov:skip=CKV_AWS_353:Not needed to find a slow query in a catalog this small.
  identifier     = var.name
  engine         = "postgres"
  engine_version = "18" # The major version the tests use. RDS picks and updates the minor one.
  instance_class = "db.t4g.micro"

  db_name  = "nextaurora"
  username = "nextaurora"

  # RDS creates the password, keeps it in Secrets Manager and rotates it every seven days.
  # Terraform never sees it, so it is not in the state file.
  manage_master_user_password = true

  storage_type      = "gp3"
  allocated_storage = 20 # GB, the smallest RDS allows.
  storage_encrypted = true

  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = var.security_group_ids
  publicly_accessible    = false
  multi_az               = false

  auto_minor_version_upgrade = true

  # Days of automatic backups. 0 would switch off restoring to a point in time.
  backup_retention_period = 1
  copy_tags_to_snapshot   = true

  # Without this, some changes, such as a new instance size, wait for the weekly maintenance window.
  # The deployment would say it succeeded before they happen. The price is a possible short
  # interruption.
  apply_immediately = true

  # Demo data that the migrations put back, so deleting the database keeps nothing. Before it
  # holds anything real, turn on deletion_protection and take a final snapshot.
  skip_final_snapshot = true
}
