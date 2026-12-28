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

# The API signs in as a user of its own, who may read the store and write orders, but not change a table. The
# migrations create that user, and MigrateFunction gives it this password.
#
# "ephemeral" means that Terraform asks AWS for a password while it runs and never writes it down: it is not
# in the state file and not in a saved plan. It gets a new one in every run and throws it away, except when
# the version below has to be written.
ephemeral "aws_secretsmanager_random_password" "api" {
  password_length     = 32
  exclude_punctuation = true
}

resource "aws_secretsmanager_secret" "api" {
  #checkov:skip=CKV_AWS_149:AWS's own key encrypts it. A key of our own costs a dollar a month and protects no better here.
  #checkov:skip=CKV2_AWS_57:Rotating it takes one more function. Only the two functions can read it, and a higher version below replaces it.
  name        = "${var.name}-api-database"
  description = "The database user of the API"

  # Deleting it is final, so that turning the database off and on again can use the name straight away.
  recovery_window_in_days = 0
}

# "_wo" is short for write-only: the value goes to AWS and is not kept. So Terraform cannot see whether it
# changed, and writes it only when this version goes up. That is also how to replace the password. The
# database gets the new one from MigrateFunction, at the end of the same deployment. Until then, for a few
# seconds, the API cannot open new connections.
resource "aws_secretsmanager_secret_version" "api" {
  secret_id = aws_secretsmanager_secret.api.id
  secret_string_wo = jsonencode({
    username = "nextaurora_api"
    password = ephemeral.aws_secretsmanager_random_password.api.random_password
  })
  secret_string_wo_version = 1
}
