terraform {
  required_version = "~> 1.13.0"

  required_providers {
    ovh = {
      source  = "ovh/ovh"
      version = "2.27.0"
    }
  }

  # The same backend and encryption as infra/live/storage/versions.tf, which explains them.
  backend "s3" {
    bucket       = "globalens-tofu-state"
    key          = "node-paid/terraform.tfstate"
    region       = "auto"
    use_lockfile = true
    endpoints = {
      s3 = "https://${var.cloudflare_account_id}.r2.cloudflarestorage.com"
    }
    use_path_style              = true
    skip_credentials_validation = true
    skip_metadata_api_check     = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_s3_checksum            = true
  }

  encryption {
    key_provider "pbkdf2" "escrow" {
      passphrase = var.state_passphrase
    }
    method "aes_gcm" "escrow" {
      keys = key_provider.pbkdf2.escrow
    }
    state {
      method   = method.aes_gcm.escrow
      enforced = true
    }
    plan {
      method   = method.aes_gcm.escrow
      enforced = true
    }
  }
}
