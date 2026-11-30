# Overlay on docker-bake.hcl. All outputs are local OCI layouts. Input must be a clean checkout
# of SOURCE_COMMIT. Use --metadata-file in the same evidence directory (deploy/README.md).
variable "SOURCE_COMMIT" {
  default = ""
  validation {
    condition     = can(regex("^[0-9a-f]{40}$", SOURCE_COMMIT))
    error_message = "Set SOURCE_COMMIT to the checked-out source revision."
  }
}

variable "EVIDENCE_DIR" {
  default = ""
  validation {
    condition     = EVIDENCE_DIR != ""
    error_message = "Set EVIDENCE_DIR to a local artifact directory."
  }
}

function "release_annotations" {
  params = [image]
  result = [
    "index:org.opencontainers.image.source=https://github.com/globalens/GlobaLens",
    "index:org.opencontainers.image.revision=${SOURCE_COMMIT}",
    "index:org.opencontainers.image.title=${image}",
  ]
}

target "postgres" {
  tags        = ["ghcr.io/globalens/postgres:${SOURCE_COMMIT}"]
  annotations = release_annotations("postgres")
  output      = ["type=oci,tar=false,dest=${EVIDENCE_DIR}/postgres"]
}

target "migrate" {
  tags        = ["ghcr.io/globalens/migrate:${SOURCE_COMMIT}"]
  annotations = release_annotations("migrate")
  output      = ["type=oci,tar=false,dest=${EVIDENCE_DIR}/migrate"]
}

target "worker" {
  tags        = ["ghcr.io/globalens/worker:${SOURCE_COMMIT}"]
  annotations = release_annotations("worker")
  output      = ["type=oci,tar=false,dest=${EVIDENCE_DIR}/worker"]
}

target "edge" {
  tags        = ["ghcr.io/globalens/edge:${SOURCE_COMMIT}"]
  annotations = release_annotations("edge")
  output      = ["type=oci,tar=false,dest=${EVIDENCE_DIR}/edge"]
}
