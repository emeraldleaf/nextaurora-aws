#!/usr/bin/env bash
# Sets up this clone's okl store: hooks, lessons, and the starter lessons that do not apply here.
# Run it from the repository root. Running it again is safe.
set -euo pipefail

okl init --repo nextaurora-aws --interests dotnet,react,method,security,messaging,terraform,aws
okl seed okl/aws-terraform.json
okl seed okl/nextaurora-aws.json
okl seed okl/react.json

# okl's own React lessons. okl adds them by itself only to a new store, so an older clone needs this.
okl seed react-defects
okl seed frontend-canon

# Replaced: the policies are written now, and what matters is who approves a change to them.
old=seed:nextaurora-aws:iam_policies_by_hand
if okl show "$old" >/dev/null 2>&1; then
  okl retire "$old" --by seed:nextaurora-aws:owner_approves_permissions \
    --reason "The policies are written, and the owner approves changes instead of writing them"
fi

# The older NextAurora throws exceptions for expected problems. This repo returns them, and its own lesson
# expected_problems_are_answers says so. okl lets a lesson for one repo replace no general one, so not "--by".
old=seed:dotnet-canon:r_exceptions_canon
if okl show "$old" >/dev/null 2>&1; then
  okl retire "$old" --obsolete \
    --reason "Handlers here return expected problems instead of throwing them"
fi

# The .NET starter packs come from the older NextAurora, which runs on tools this repo does not use.
# Only lessons about those tools are listed. General ones that mention them in passing stay.
retired=(
  dotnet-canon:dec_asb_removed
  dotnet-canon:r_aspire_azure_fallback
  dotnet-canon:r_aspire_versions
  dotnet-canon:r_aspire_waitfor
  dotnet-canon:r_wolverine_inbox
  dotnet-canon:r_wolverine_instance_middleware
  dotnet-canon:r_wolverine_lockstep
  dotnet-canon:ts_azure_service_bus
  dotnet-canon:ts_dead_observability
  dotnet-decisions:pd_nonhandler_outbox_idbcontextoutbox
  dotnet-decisions:pd_transport_decision_tree
  dotnet-decisions:pd_wolverine6_runtime_compilation_split
  dotnet-decisions:pd_wolverine6_service_location_policy
  dotnet-decisions:pd_wolverine_middleware_order
  dotnet-decisions:pd_wolverine_over_mediatr_masstransit
  dotnet-defects:nc_handler_di
  dotnet-defects:nc_outbox_atomicity
  dotnet-defects:nc_topology_race
  dotnet-review-surfaces:rs_meter_wildcard_registration
)
for lesson in "${retired[@]}"; do
  okl retire "seed:$lesson" --obsolete \
    --reason "This repo does not use Wolverine, Aspire, gRPC, RabbitMQ or Azure Service Bus"
done

# Ties a lesson to the files it is about, and proves it with a check. When those files change, a push
# stops until the check has passed again: run "okl reverify --yes" and push once more.
prove() {
  okl update "$1" --files "$2"
  okl verify "$1" --run "$3" --expect "$4"
}

# The checks are Terraform tests, which create nothing. A folder that is ready stays as it is: one that
# already uses the state bucket would ask for an AWS sign-in here. "validate" fails if anything is missing.
for folder in app bootstrap; do
  terraform -chdir="infra/$folder" validate >/dev/null 2>&1 ||
    terraform -chdir="infra/$folder" init -backend=false -input=false >/dev/null
done
access="terraform -chdir=infra/bootstrap test -no-color"
modules="terraform -chdir=infra/app test -no-color -filter=tests/modules.tftest.hcl"

prove seed:nextaurora-aws:two_ci_roles infra/bootstrap/policies/ci-plan.json.tftpl \
  "$access" 'run "pull_requests_only_read"... pass'
prove seed:aws-terraform:aws_boundary_for_role_creators "infra/bootstrap/policies/ci-apply.json.tftpl,infra/bootstrap/policies/fn-boundary.json.tftpl" \
  "$access" 'run "deployments_cannot_widen_their_access"... pass'
prove seed:aws-terraform:aws_oidc_exact_subject infra/bootstrap/github_oidc.tf \
  "$access" 'run "sign_in_is_exact"... pass'
# The access tests keep ACLs off, and this one keeps the public out.
prove seed:aws-terraform:aws_s3_no_acls infra/app/modules/storefront/main.tf \
  "$access && $modules" 'run "store_is_private_behind_cloudfront"... pass'
prove seed:aws-terraform:tf_rds_managed_password infra/app/modules/database/main.tf \
  "$modules" 'run "database_is_private"... pass'
