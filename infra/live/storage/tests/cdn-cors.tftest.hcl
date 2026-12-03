mock_provider "cloudflare" {}

variables {
  cloudflare_account_id = "00000000000000000000000000000000"
  state_passphrase      = "synthetic-local-plan-fixture-only"
}

run "unconfigured" {
  command = plan
  variables {
    site_config_file = "tests/site-unconfigured.json"
  }
  assert {
    condition     = length(cloudflare_r2_bucket_cors.cdn) == 0
    error_message = "No CORS origins are published before the site is configured."
  }
}

run "configured" {
  command = plan
  variables {
    site_config_file = "tests/site-configured.json"
  }
  assert {
    condition = (
      cloudflare_r2_bucket_cors.cdn[0].bucket_name == "globalens-cdn" &&
      length(cloudflare_r2_bucket_cors.cdn[0].rules) == 1 &&
      jsonencode(cloudflare_r2_bucket_cors.cdn[0].rules[0].allowed) == jsonencode(jsondecode(file("tests/reader-policy.json")).allowed) &&
      jsonencode(cloudflare_r2_bucket_cors.cdn[0].rules[0].expose_headers) == jsonencode(jsondecode(file("tests/reader-policy.json")).expose_headers)
    )
    error_message = "The sole public CDN rule must match the browser-tested methods, origins and header contract."
  }
}

run "invalid_hosts" {
  command = plan
  variables {
    site_config_file = "tests/site-invalid.json"
  }
  expect_failures = [cloudflare_r2_bucket_cors.cdn]
}

run "different_worker" {
  command = plan
  variables {
    site_config_file = "tests/site-mismatched.json"
  }
  expect_failures = [cloudflare_r2_bucket_cors.cdn]
}

run "site_inventory" {
  command = plan
  assert {
    condition     = jsonencode(local.cdn_site) == jsonencode(jsondecode(file("../../../apps/web/site.config.json")))
    error_message = "The normal storage plan and web build must use the same host inventory."
  }
}
