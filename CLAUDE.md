@AGENTS.md

## Claude Code only

`.claude/settings.json` enforces some of the rules above for Claude Code: a Stop hook runs `mise run check` and blocks "done" while it fails, and deny rules and a PreToolUse hook refuse OpenTofu and Terraform applies and destroys, deploy and image-push commands, and SSH to a node.
