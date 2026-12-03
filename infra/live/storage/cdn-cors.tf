# The browser and CSP use the same host inventory. Nulls leave this rule absent during bootstrap.
variable "site_config_file" {
  type        = string
  description = "Path from the storage stack to the web host inventory. Fixture plans can supply a synthetic inventory."
  default     = "../../../apps/web/site.config.json"
}

locals {
  cdn_site       = jsondecode(file("${path.module}/${var.site_config_file}"))
  production     = local.cdn_site.production.site
  preview_suffix = local.cdn_site.preview.siteSuffix
  dns_label      = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?"
  cdn_origins = concat(
    [for host in [local.production] : "https://${host}" if host != null],
    [for suffix in [local.preview_suffix] : "https://*${suffix}" if suffix != null],
  )
}

resource "cloudflare_r2_bucket_cors" "cdn" {
  count       = length(local.cdn_origins) > 0 ? 1 : 0
  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.cdn.name

  rules = [{
    allowed = {
      origins = local.cdn_origins
      methods = ["GET", "HEAD"]
      headers = ["Range"]
    }
    # Content-Length, Cache-Control and Expires are already CORS-safelisted.
    expose_headers = ["Content-Range", "Content-Encoding", "ETag"]
  }]

  lifecycle {
    prevent_destroy = true
    precondition {
      condition = (
        (local.production == null || can(regex("^${local.dns_label}(\\.${local.dns_label})+$", local.production))) &&
        (local.preview_suffix == null || can(regex("^-${local.dns_label}\\.${local.dns_label}\\.workers\\.dev$", local.preview_suffix)))
      )
      error_message = "Use an exact lowercase production hostname and a preview suffix of -<worker>.<account>.workers.dev."
    }
    precondition {
      condition = (
        local.production == null || local.preview_suffix == null ? true :
        !endswith(local.production, ".workers.dev") || local.preview_suffix == "-${local.production}"
      )
      error_message = "For a workers.dev production site, the preview suffix must name that same Worker and account."
    }
  }
}
