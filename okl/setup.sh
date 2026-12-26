#!/usr/bin/env bash
# Sets up this clone's okl store: hooks, lessons, and the starter lessons that do not apply here.
# Run it from the repository root. Running it again is safe.
set -euo pipefail

okl init --repo nextaurora-aws --interests dotnet,method,security,messaging,terraform,aws
okl seed okl/aws-terraform.json
okl seed okl/nextaurora-aws.json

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
