# The paid server. The owner orders it by hand (docs/runbooks/server.md) and it is imported here,
# so OpenTofu never places an order and never pays for one.
#
# This provider cancels the server's contract when the resource is destroyed, and reinstalls the
# system when image_id changes. Neither may ever happen from a plan: prevent_destroy refuses the
# first, ignore_changes the second. A reinstallation is .github/workflows/rebuild.yml.

# Credentials: OVH_APPLICATION_KEY, OVH_APPLICATION_SECRET and OVH_CONSUMER_KEY.
provider "ovh" {
  endpoint = "ovh-us"
}

import {
  to = ovh_vps.paid
  id = var.ovh_service_name
}

resource "ovh_vps" "paid" {
  lifecycle {
    prevent_destroy = true
    ignore_changes  = all
  }
}
