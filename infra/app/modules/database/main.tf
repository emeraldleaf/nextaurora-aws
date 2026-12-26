resource "aws_db_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.subnet_ids
}

resource "aws_db_instance" "this" {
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

  backup_retention_period = 1
  apply_immediately       = true

  # Demo data that the migrations put back, so deleting the database keeps nothing. Before it
  # holds anything real, turn on deletion_protection and take a final snapshot.
  skip_final_snapshot = true
}
