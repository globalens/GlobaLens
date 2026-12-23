"""The repository's own rules for its GitHub Actions workflows (P1 task 5, ADR-0011).

zizmor audits the workflows for known weaknesses. These tests hold the rules that are this
repository's choices, so that a later edit cannot quietly drop one:

- `permissions: {}` at the top of every workflow, and each job names the least it needs;
- every action pinned by a full commit SHA with a version comment, one pin per action;
- harden-runner first in every job that runs an action, blocking all egress but an allow-list;
- no `pull_request_target` trigger, `workflow_run` in one workflow that only ever runs main's code,
  and no checkout that keeps its token;
- `ci-ok` needs every other job in `ci.yml` and runs even when one of them fails;
- the Claude review skips cleanly when its token is missing.

They read files only, so they run under `mise run check`.
"""

from __future__ import annotations

import re
import tomllib
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import cast

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW_DIR = ROOT / ".github" / "workflows"
EXPECTED_WORKFLOWS = {
    "basemap-publish.yml",
    "basemap.yml",
    "chaos-nightly.yml",
    "chaos.yml",
    "ci.yml",
    "claude-review.yml",
    "codeql.yml",
    "free-preview.yml",
    "images.yml",
    "infrastructure.yml",
    "rebuild.yml",
    "rehearsal.yml",
    "release-please.yml",
    "site-preview-publish.yml",
    "site-preview.yml",
    "site.yml",
}

# GitHub's permission scopes for GITHUB_TOKEN, and the only write access any job may hold.
SCOPES = {
    "actions",
    "attestations",
    "checks",
    "contents",
    "deployments",
    "discussions",
    "id-token",
    "issues",
    "models",
    "packages",
    "pages",
    "pull-requests",
    "repository-projects",
    "security-events",
    "statuses",
}
WRITE_ALLOWED = {
    ("basemap-publish.yml", "propose"): {"contents", "pull-requests"},
    ("codeql.yml", "analyze"): {"security-events"},
    ("release-please.yml", "release-please"): {"contents", "issues", "pull-requests"},
    ("claude-review.yml", "review"): {"pull-requests"},
    ("images.yml", "build"): {"packages"},
    ("images.yml", "index"): {"packages"},
    ("images.yml", "propose"): {"contents", "pull-requests"},
}

RUNNERS = {"ubuntu-24.04", "ubuntu-24.04-arm"}
SHA_PIN = re.compile(r"^(?P<action>[\w.-]+/[\w.-]+)(?:/[\w./-]+)?@(?P<sha>[0-9a-f]{40})$")
VERSION_COMMENT = re.compile(r"^# (?P<version>v\d+\.\d+\.\d+)$")
USES_LINE = re.compile(r"^\s*(?:-\s+)?uses:\s*(?P<ref>[^\s#]+)\s*(?P<comment>#.*)?$")
ENDPOINT = re.compile(r"^(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+:\d{1,5}$")


@dataclass(frozen=True)
class Workflow:
    path: Path
    text: str
    doc: dict[str, object]

    @property
    def name(self) -> str:
        return self.path.name

    def triggers(self) -> dict[str, object]:
        # PyYAML follows YAML 1.1, where a bare `on` key is the boolean True. GitHub reads it as
        # the string "on".
        doc = cast("dict[object, object]", self.doc)
        value = doc.get("on", doc.get(True))
        if isinstance(value, str):
            return {value: None}
        if isinstance(value, list):
            return {str(item): None for item in cast("list[object]", value)}
        return mapping(value, f"{self.name}: on")

    def jobs(self) -> dict[str, dict[str, object]]:
        jobs = mapping(self.doc.get("jobs"), f"{self.name}: jobs")
        return {name: mapping(job, f"{self.name}: jobs.{name}") for name, job in jobs.items()}


def mapping(value: object, where: str) -> dict[str, object]:
    assert isinstance(value, dict), f"{where}: expected a mapping, found {value!r}"
    return cast("dict[str, object]", value)


def sequence(value: object, where: str) -> list[object]:
    assert isinstance(value, list), f"{where}: expected a list, found {value!r}"
    return cast("list[object]", value)


def steps(job: dict[str, object], where: str) -> list[dict[str, object]]:
    return [
        mapping(step, f"{where}.steps[{index}]")
        for index, step in enumerate(sequence(job.get("steps", []), f"{where}.steps"))
    ]


def load(path: Path) -> Workflow:
    text = path.read_text(encoding="utf-8")
    return Workflow(path, text, mapping(yaml.safe_load(text), path.name))


def workflow_paths() -> list[Path]:
    return sorted([*WORKFLOW_DIR.glob("*.yml"), *WORKFLOW_DIR.glob("*.yaml")])


def workflows() -> list[Workflow]:
    return [load(path) for path in workflow_paths()]


def by_name(name: str) -> Workflow:
    return load(WORKFLOW_DIR / name)


def expression(value: object) -> str:
    """An `if:` value without the optional `${{ }}` wrapper, whitespace collapsed."""
    text = str(value).strip()
    if text.startswith("${{") and text.endswith("}}"):
        text = text[3:-2]
    return " ".join(text.split())


def uses_steps(workflow: Workflow) -> list[tuple[str, dict[str, object]]]:
    found: list[tuple[str, dict[str, object]]] = []
    for job_name, job in workflow.jobs().items():
        where = f"{workflow.name}: jobs.{job_name}"
        found.extend((job_name, step) for step in steps(job, where) if "uses" in step)
    return found


def endpoints(step: dict[str, object]) -> list[str]:
    options = mapping(step.get("with", {}), "harden-runner with")
    return str(options.get("allowed-endpoints") or "").split()


WORKFLOW_PARAMS = [pytest.param(path, id=path.name) for path in workflow_paths()]


def test_the_expected_workflows_exist() -> None:
    assert {path.name for path in workflow_paths()} == EXPECTED_WORKFLOWS


@pytest.mark.parametrize("path", WORKFLOW_PARAMS)
def test_top_level_permissions_are_empty(path: Path) -> None:
    workflow = load(path)
    assert workflow.doc.get("permissions") == {}, f"{workflow.name}: needs `permissions: {{}}`"


@pytest.mark.parametrize("path", WORKFLOW_PARAMS)
def test_every_job_names_its_own_permissions(path: Path) -> None:
    workflow = load(path)
    for job_name, job in workflow.jobs().items():
        where = f"{workflow.name}: jobs.{job_name}.permissions"
        assert "permissions" in job, f"{where} is missing"
        granted = mapping(job["permissions"], where)
        assert set(granted) <= SCOPES, f"{where}: unknown scope in {sorted(granted)}"
        assert set(map(str, granted.values())) <= {"read", "write", "none"}, where
        writes = {scope for scope, level in granted.items() if level == "write"}
        allowed = WRITE_ALLOWED.get((workflow.name, job_name), set())
        assert writes <= allowed, f"{where}: write access to {sorted(writes - allowed)}"


@pytest.mark.parametrize("path", WORKFLOW_PARAMS)
def test_every_action_is_pinned_by_commit_sha_with_a_version_comment(path: Path) -> None:
    workflow = load(path)
    lines = [line for line in workflow.text.splitlines() if USES_LINE.match(line)]
    assert len(lines) == len(uses_steps(workflow)), f"{workflow.name}: a `uses:` the test missed"
    for line in lines:
        match = USES_LINE.match(line)
        assert match is not None
        ref, comment = match["ref"], (match["comment"] or "").strip()
        assert SHA_PIN.match(ref), f"{workflow.name}: `{ref}` is not pinned by a full commit SHA"
        assert VERSION_COMMENT.match(comment), (
            f"{workflow.name}: `{ref}` needs a `# vX.Y.Z` comment"
        )


def test_each_action_has_one_pin_across_workflows() -> None:
    pins: dict[str, set[str]] = {}
    for workflow in workflows():
        for line in workflow.text.splitlines():
            match = USES_LINE.match(line)
            if match is None:
                continue
            pin = SHA_PIN.match(match["ref"])
            assert pin is not None
            pins.setdefault(pin["action"], set()).add(f"{pin['sha']} {match['comment']}")
    split = {action: sorted(found) for action, found in pins.items() if len(found) > 1}
    assert not split, f"actions pinned at more than one commit: {split}"


@pytest.mark.parametrize("path", WORKFLOW_PARAMS)
def test_harden_runner_blocks_egress_first_in_every_job_that_runs_an_action(path: Path) -> None:
    workflow = load(path)
    for job_name, job in workflow.jobs().items():
        where = f"{workflow.name}: jobs.{job_name}"
        job_steps = steps(job, where)
        if not any("uses" in step for step in job_steps):
            continue  # shell steps only, nothing fetched: ci-ok
        first = job_steps[0]
        assert str(first.get("uses", "")).startswith("step-security/harden-runner@"), (
            f"{where}: the first step must be harden-runner"
        )
        options = mapping(first.get("with", {}), f"{where}: harden-runner with")
        assert options.get("egress-policy") == "block", f"{where}: egress-policy must be block"
        # The allow-list is the control. Per-lookup and per-connection records stay on the
        # runner (ADR-0011 says what StepSecurity would otherwise receive).
        assert options.get("disable-telemetry") is True, f"{where}: disable-telemetry: true"
        allowed = endpoints(first)
        assert allowed, f"{where}: an empty allow-list"
        assert len(allowed) == len(set(allowed)), f"{where}: an endpoint is listed twice"
        bad = [entry for entry in allowed if not ENDPOINT.match(entry)]
        assert not bad, f"{where}: not host:port: {bad}"


@pytest.mark.parametrize("path", WORKFLOW_PARAMS)
def test_no_trigger_runs_untrusted_code_with_secrets(path: Path) -> None:
    workflow = load(path)
    dangerous = {"pull_request_target", "workflow_run"} & set(workflow.triggers())
    if workflow.name == "site-preview-publish.yml":  # the test of the preview pages holds its rules
        dangerous -= {"workflow_run"}
    assert not dangerous, f"{workflow.name}: triggered by {sorted(dangerous)}"


@pytest.mark.parametrize("path", WORKFLOW_PARAMS)
def test_checkout_never_keeps_its_token(path: Path) -> None:
    workflow = load(path)
    for job_name, step in uses_steps(workflow):
        if str(step["uses"]).startswith("actions/checkout@"):
            options = mapping(step.get("with", {}), f"{workflow.name}: {job_name} checkout")
            assert options.get("persist-credentials") is False, (
                f"{workflow.name}: jobs.{job_name}: checkout needs `persist-credentials: false`"
            )


@pytest.mark.parametrize("path", WORKFLOW_PARAMS)
def test_jobs_have_timeouts_and_pinned_runners(path: Path) -> None:
    workflow = load(path)
    for job_name, job in workflow.jobs().items():
        where = f"{workflow.name}: jobs.{job_name}"
        timeout = job.get("timeout-minutes")
        assert isinstance(timeout, int) and 0 < timeout <= 60, f"{where}: timeout-minutes"
        runs_on = str(job.get("runs-on"))
        if runs_on.startswith("${{"):
            strategy = mapping(job.get("strategy"), f"{where}.strategy")
            matrix = mapping(strategy.get("matrix"), f"{where}.strategy.matrix")
            labels = {str(label) for label in sequence(matrix.get("runner"), f"{where} runner")}
            assert runs_on == "${{ matrix.runner }}", f"{where}: runs-on"
        else:
            labels = {runs_on}
        assert labels <= RUNNERS, f"{where}: runners {sorted(labels - RUNNERS)} are not pinned"


def test_ci_runs_on_pull_requests_and_in_the_merge_queue() -> None:
    triggers = set(by_name("ci.yml").triggers())
    assert {"pull_request", "merge_group"} <= triggers


def test_ci_ok_needs_every_other_job_and_always_runs() -> None:
    jobs = by_name("ci.yml").jobs()
    ci_ok = jobs["ci-ok"]
    needs = ci_ok.get("needs")
    needed = {str(needs)} if isinstance(needs, str) else set(map(str, sequence(needs, "needs")))
    assert needed == set(jobs) - {"ci-ok"}, "ci-ok must need every other job in ci.yml"
    assert expression(ci_ok.get("if")) == "always()"
    assert ci_ok.get("permissions") == {}


def test_ci_ok_fails_when_a_needed_job_failed_was_cancelled_or_did_not_run() -> None:
    ci_ok = by_name("ci.yml").jobs()["ci-ok"]
    failing = [
        step
        for step in steps(ci_ok, "ci.yml: jobs.ci-ok")
        if "needs.*.result" in expression(step.get("if", ""))
    ]
    assert len(failing) == 1, "ci-ok needs exactly one step that fails on a bad result"
    condition = expression(failing[0]["if"])
    assert "contains(needs.*.result, 'failure')" in condition
    assert "contains(needs.*.result, 'cancelled')" in condition
    # A skipped job checked nothing. No job in ci.yml may be skipped.
    assert "contains(needs.*.result, 'skipped')" in condition
    assert str(failing[0].get("run", "")).strip().endswith("exit 1")


def test_ci_affected_run_compares_against_the_event_base() -> None:
    check = by_name("ci.yml").jobs()["check"]
    job_steps = steps(check, "ci.yml: jobs.check")
    checkout = next(s for s in job_steps if str(s.get("uses", "")).startswith("actions/checkout@"))
    assert mapping(checkout.get("with"), "checkout with").get("fetch-depth") == 0
    affected = [s for s in job_steps if "--affected" in str(s.get("run", ""))]
    assert len(affected) == 1
    env = mapping(affected[0].get("env"), "affected step env")
    base = expression(env.get("TURBO_SCM_BASE"))
    assert "github.event.pull_request.base.sha" in base
    assert "github.event.merge_group.base_sha" in base


@pytest.mark.parametrize("path", WORKFLOW_PARAMS)
def test_every_job_with_mise_action_allows_sigstores_trust_root(path: Path) -> None:
    # mise-action checks the mise it downloads against a Sigstore-signed packslip, which needs
    # Sigstore's trust root. The OSV-Scanner job of pull request 14's first run failed without it.
    workflow = load(path)
    for job_name, job in workflow.jobs().items():
        job_steps = steps(job, f"{workflow.name}: jobs.{job_name}")
        if any(str(s.get("uses", "")).startswith("jdx/mise-action@") for s in job_steps):
            allowed = endpoints(job_steps[0])
            assert "tuf-repo-cdn.sigstore.dev:443" in allowed, f"{workflow.name}: {job_name}"


def version_tuple(text: str) -> tuple[int, ...]:
    return tuple(int(part) for part in text.lstrip("v").split("."))


def test_ci_uses_the_devcontainer_mise_and_at_least_mise_toml_minimum() -> None:
    env = mapping(by_name("ci.yml").doc.get("env"), "ci.yml env")
    ci_version = str(env.get("MISE_VERSION"))
    dockerfile = (ROOT / ".devcontainer" / "Dockerfile").read_text(encoding="utf-8")
    match = re.search(r"^ARG MISE_VERSION=v(?P<version>[\d.]+)$", dockerfile, re.MULTILINE)
    assert match is not None, "the devcontainer no longer pins mise with ARG MISE_VERSION"
    assert ci_version == match["version"], "CI and the devcontainer run different mise versions"
    minimum = str(tomllib.loads((ROOT / "mise.toml").read_text(encoding="utf-8"))["min_version"])
    assert version_tuple(ci_version) >= version_tuple(minimum)
    for job_name, step in uses_steps(by_name("ci.yml")):
        if str(step["uses"]).startswith("jdx/mise-action@"):
            options = mapping(step.get("with"), f"ci.yml: {job_name} mise-action with")
            assert expression(options.get("version")) == "env.MISE_VERSION", job_name


def test_claude_review_skips_cleanly_without_its_token() -> None:
    workflow = by_name("claude-review.yml")
    review = workflow.jobs()["review"]
    condition = expression(review.get("if"))
    # Never on a fork's pull request (no secrets there), a draft, or a bot's pull request.
    assert "github.event.pull_request.head.repo.full_name == github.repository" in condition
    assert "github.event.pull_request.draft" in condition
    assert "github.event.pull_request.user.type != 'Bot'" in condition
    env = mapping(review.get("env"), "claude-review.yml: jobs.review.env")
    flag = expression(env.get("HAS_CLAUDE_TOKEN"))
    assert flag == "secrets.CLAUDE_CODE_OAUTH_TOKEN != ''"
    job_steps = steps(review, "claude-review.yml: jobs.review")
    action_steps = [s for s in job_steps if str(s.get("uses", "")).startswith("anthropics/")]
    assert action_steps, "the review step is missing"
    for step in action_steps:
        assert expression(step.get("if")) == "env.HAS_CLAUDE_TOKEN == 'true'"
    notices = [
        s for s in job_steps if expression(s.get("if", "")) == "env.HAS_CLAUDE_TOKEN != 'true'"
    ]
    assert notices and "::notice" in str(notices[0].get("run", "")), "no skip notice"
    # An unattended run carries both caps (master plan, Appendix D, "Usage").
    for step in action_steps:
        claude_args = str(mapping(step.get("with"), "review with").get("claude_args", ""))
        assert re.search(r"--max-turns \d+", claude_args), "the review needs --max-turns"
        assert re.search(r"--max-budget-usd \d+", claude_args), "the review needs --max-budget-usd"


@pytest.mark.parametrize("path", WORKFLOW_PARAMS)
def test_secrets_never_reach_a_shell_script(path: Path) -> None:
    workflow = load(path)
    for job_name, job in workflow.jobs().items():
        for step in steps(job, f"{workflow.name}: jobs.{job_name}"):
            assert "secrets." not in str(step.get("run", "")), f"{workflow.name}: {job_name}"


def test_every_osv_exception_names_one_advisory_with_a_reason_and_an_end_date() -> None:
    path = ROOT / ".github" / "osv-scanner.toml"
    config = tomllib.loads(path.read_text(encoding="utf-8"))
    for entry in sequence(config.get("IgnoredVulns", []), "IgnoredVulns"):
        exception = mapping(entry, "IgnoredVulns entry")
        assert re.fullmatch(r"[A-Z]+-[\w-]+", str(exception.get("id", ""))), exception
        assert len(str(exception.get("reason", ""))) >= 80, f"{exception['id']}: explain why"
        assert isinstance(exception.get("effectiveUntil"), date), f"{exception['id']}: no end date"
        assert "ignoreUntil" not in exception, "OSV-Scanner 2 reads effectiveUntil"
    assert '--config "${GITHUB_WORKSPACE}/.github/osv-scanner.toml"' in by_name("ci.yml").text


def test_ci_requires_export_checks_and_the_full_desktop_and_phone_suite() -> None:
    """Release checks use the built files and the Chrome installed on the x64 runner."""
    jobs = by_name("ci.yml").jobs()
    pnpm = "mise exec -- pnpm --filter @globalens/web exec playwright test"

    check = steps(jobs["check"], "check")
    assert jobs["check"]["runs-on"] == "ubuntu-24.04"
    runs = [str(step.get("run", "")).strip() for step in check]
    export = runs.index("mise run web:check")
    native = runs.index(f"{pnpm} --config playwright.hosting.config.ts")
    assert export < native

    browser = jobs["browser"]
    assert browser["runs-on"] == "ubuntu-24.04" and "if" not in browser
    listed = steps(browser, "browser")
    commands = [str(step.get("run", "")).strip() for step in listed]
    build = commands.index("mise run web:check")  # each part tests an export that passed
    suite = commands.index(f'{pnpm} --workers=1 --shard="${{PART}}/${{PARTS}}"')
    assert build < suite
    env = mapping(listed[suite]["env"], "browser environment")
    assert env["GLOBALENS_BROWSER_CHANNEL"] == "chrome"

    for step in (check[export], check[native], listed[build], listed[suite]):
        assert "if" not in step and "continue-on-error" not in step
    assert "continue-on-error" not in browser and "continue-on-error" not in jobs["check"]


def test_the_browser_suites_parts_leave_no_test_out() -> None:
    # The total comes from the matrix itself, so the two cannot drift apart. Each machine works out
    # its own tests (apps/web/scripts/lib/parts.ts, whose test lists all four parts).
    browser = by_name("ci.yml").jobs()["browser"]
    strategy = mapping(browser.get("strategy"), "browser strategy")
    assert strategy.get("fail-fast") is False, "one red part must not hide what the others find"
    matrix = mapping(strategy.get("matrix"), "browser matrix")
    assert matrix == {"part": [1, 2, 3, 4]}, "four parts, none left out or added by hand"
    suite = next(s for s in steps(browser, "browser") if "--shard" in str(s.get("run", "")))
    env = mapping(suite["env"], "browser environment")
    assert expression(env["PART"]) == "matrix.part"
    assert expression(env["PARTS"]) == "strategy.job-total"


def test_a_red_browser_part_keeps_its_pictures() -> None:
    # Chats take the newspaper's reference pictures from GitHub's Chrome: a failed comparison
    # must leave the picture where they can fetch it.
    upload = next(
        step
        for step in steps(by_name("ci.yml").jobs()["browser"], "browser")
        if str(step.get("uses", "")).startswith("actions/upload-artifact@")
    )
    assert expression(upload.get("if")) == "failure() || cancelled()"
    options = mapping(upload.get("with"), "upload with")
    assert options["path"] == "apps/web/test-results"
    name = str(options["name"])
    assert "${{ matrix.part }}" in name and "${{ github.run_attempt }}" in name


def test_node_image_and_fixture_download_hosts_are_scoped_to_architecture_tests() -> None:
    required = {
        "deb.debian.org:80",
        "ghcr.io:443",
        "pkg-containers.githubusercontent.com:443",
        "docker-images-prod.s3.dualstack.us-east-1.amazonaws.com:443",
    }
    for name, job in by_name("ci.yml").jobs().items():
        allowed = set(endpoints(steps(job, name)[0]))
        if name == "test":
            assert required <= allowed
        else:
            assert required.isdisjoint(allowed)


def test_basemap_build_can_fetch_pinned_docker_hub_blobs() -> None:
    host = "docker-images-prod.s3.dualstack.us-east-1.amazonaws.com:443"
    build = by_name("basemap.yml").jobs()["build"]
    assert host in endpoints(steps(build, "build")[0])


def checkout_refs(job: dict[str, object], where: str) -> list[object]:
    return [
        mapping(step["with"], "checkout with").get("ref")
        for step in steps(job, where)
        if str(step.get("uses", "")).startswith("actions/checkout@")
    ]


def named(job: dict[str, object], name: str) -> dict[str, object]:
    return next(step for step in steps(job, name) if step.get("name") == name)


def in_order(job: dict[str, object], *names: str) -> bool:
    listed = [str(step.get("name")) for step in steps(job, "job")]
    places = [listed.index(name) for name in names]
    return places == sorted(places)


PRODUCTION = [
    "basemap-publish.yml",
    "free-preview.yml",
    "infrastructure.yml",
    "site-preview-publish.yml",
    "site-preview.yml",
    "site.yml",
]


@pytest.mark.parametrize("name", PRODUCTION)
def test_the_first_job_holds_no_key_and_asks_how_main_is_protected(name: str) -> None:
    # It names no environment either: GitHub would create one that is missing, unprotected.
    ready = by_name(name).jobs()["ready"]
    assert "environment" not in ready and "secrets." not in str(ready)
    look = "".join(str(step.get("run", "")) for step in steps(ready, "ready"))
    assert "infra/ci/guard.py main " in look and "::notice" in look


@pytest.mark.parametrize("name", PRODUCTION)
def test_no_step_of_a_production_workflow_may_fail_in_silence(name: str) -> None:
    for job_name, job in by_name(name).jobs().items():
        for part in (job, *steps(job, job_name)):
            assert "continue-on-error" not in part, f"{name}: jobs.{job_name}"


def test_the_free_preview_needs_a_person_the_switch_and_a_protected_environment() -> None:
    workflow = by_name("free-preview.yml")
    assert set(workflow.triggers()) == {"workflow_dispatch"}
    jobs = workflow.jobs()
    assert set(jobs) == {"ready", "build", "publish", "remove"}
    assert "environment" not in jobs["build"] and "secrets." not in str(jobs["build"])
    look = str(steps(jobs["ready"], "ready")[-1]["run"])
    assert "guard.py main only-main:free-preview asks:free-preview" in look
    for name in ("publish", "remove"):
        assert mapping(jobs[name]["environment"], name)["name"] == "free-preview"
        assert expression(jobs[name]["if"]) == f"needs.ready.outputs.{name} == 'true'"
    assert in_order(
        jobs["publish"],
        "Fetch the approved day and check its hash",
        "Make sure main still approves this day",
        "Publish",
        "Check it from outside",
        "Take it down when a check failed",
    )
    # A preview that fails its checks comes down. One whose upload failed is the old one, and stays.
    assert expression(named(jobs["publish"], "Take it down when a check failed")["if"]) == (
        "(failure() || cancelled()) "
        """&& contains(fromJSON('["success", "cancelled"]'), steps.deploy.outcome)"""
    )
    # Taking it down installs nothing, so nothing can stand in its way.
    assert "mise" not in str(steps(jobs["remove"], "remove")[1:])
    delete = named(jobs["remove"], "Delete the preview and every file in it")["run"]
    assert delete == "python3 -I infra/ci/workers.py delete globalens-preview"
    # The day is third-party text: it goes to Cloudflare, never into a public build artifact.
    uploads = [
        mapping(step["with"], "upload with")
        for _, step in uses_steps(workflow)
        if str(step["uses"]).startswith("actions/upload-artifact@")
    ]
    assert [str(upload["path"]).split() for upload in uploads] == [
        ["apps/web/out", "apps/web/site.config.json"]
    ]


def test_infrastructure_changes_only_from_main_and_one_stack_at_a_time() -> None:
    workflow = by_name("infrastructure.yml")
    jobs = workflow.jobs()
    assert set(jobs) == {"ready", "plan", "apply"}
    look = str(steps(jobs["ready"], "ready")[-1]["run"])
    assert "HEAD_REPO" in look
    assert "asks:infrastructure-plan" in look and "only-main:production" in look
    assert checkout_refs(jobs["ready"], "ready") == ["main"]
    assert expression(jobs["plan"]["if"]) == "needs.ready.outputs.go == 'true'"
    # A pull request never meets the production keys.
    environment = expression(mapping(jobs["plan"]["environment"], "plan")["name"])
    assert environment == (
        "github.event_name == 'pull_request' && 'infrastructure-plan' || 'production'"
    )
    assert "stacks.py plan" in str(steps(jobs["plan"], "plan")[-1]["run"])
    # The programs beside the keys are main's: a pull request's mise.toml could name any other.
    install = next(s for s in steps(jobs["plan"], "plan") if "mise-action" in str(s.get("uses")))
    options = mapping(install["with"], "mise-action with")
    assert options["working_directory"] == "tools" and options["add_shims_to_path"] is False
    tools, change = (
        mapping(step["with"], "checkout with")
        for step in steps(jobs["plan"], "plan")
        if "checkout" in str(step.get("uses"))
    )
    assert (tools["ref"], tools["path"], change["path"]) == ("main", "tools", "change")
    assert steps(jobs["plan"], "plan")[-1]["working-directory"] == "change"
    # A second run of an old change plans and applies today's main.
    assert expression(change["ref"]) == "github.event_name != 'pull_request' && 'main' || ''"
    apply = jobs["apply"]
    assert checkout_refs(apply, "apply") == ["main"]
    condition = expression(apply["if"])
    assert "github.event_name != 'pull_request'" in condition
    assert "github.ref == 'refs/heads/main'" in condition
    assert mapping(apply["environment"], "apply")["name"] == "production"
    strategy = mapping(apply["strategy"], "strategy")
    assert strategy["max-parallel"] == 1 and strategy["fail-fast"] is True
    # A run that is changing something is never cancelled half way.
    concurrency = mapping(workflow.doc["concurrency"], "concurrency")
    assert expression(concurrency["cancel-in-progress"]) == "github.event_name == 'pull_request'"


def test_the_site_is_built_from_the_lock_checked_and_put_back_when_it_fails() -> None:
    workflow = by_name("site.yml")
    jobs = workflow.jobs()
    assert set(jobs) == {"ready", "build", "deploy"}
    push = mapping(workflow.triggers()["push"], "push")
    assert push["branches"] == ["main"] and "deploy/prod.lock" in cast(list[str], push["paths"])
    assert expression(jobs["ready"]["if"]) == "github.ref == 'refs/heads/main'"
    assert mapping(workflow.doc["concurrency"], "concurrency")["cancel-in-progress"] is False
    assert "environment" not in jobs["build"] and "secrets." not in str(jobs["build"])
    assert expression(jobs["build"]["if"]) == "needs.ready.outputs.source != ''"
    assert "if" not in jobs["deploy"] and jobs["deploy"]["needs"] == ["ready", "build"]
    assert mapping(jobs["deploy"]["environment"], "deploy")["name"] == "production"
    # The page, the checks and the tools all come from the commit that main's lock approves.
    assert checkout_refs(jobs["ready"], "ready") == ["main"]
    for name in ("build", "deploy"):
        assert checkout_refs(jobs[name], name) == ["${{ needs.ready.outputs.source }}"]
    listed = steps(jobs["deploy"], "deploy")
    assert [str(step.get("name")) for step in listed][-6:] == [
        "Note the version that is live now",
        "Make sure main still names this release",
        "Put the release up",
        "Check it from outside",
        "Go back to the version before, when a check failed",
        "Turn the run red when the news is old",
    ]
    check = str(listed[-3]["run"])
    assert '--commit "${SOURCE}"' in check
    assert re.findall(r"--max-age-minutes (\S+)", check) == ["90"]
    assert expression(listed[-2]["if"]) == (
        "(failure() || cancelled()) && steps.deploy.outcome != 'skipped'"
    )
    assert expression(listed[-1]["if"]) == "steps.check.outputs.old == 'true'"


def test_a_pull_requests_code_never_runs_beside_the_preview_key() -> None:
    # A branch can change this workflow, so it holds no key and names no environment at all.
    building = by_name("site-preview.yml")
    assert set(building.triggers()) == {"pull_request"}
    assert "secrets." not in building.text
    jobs = building.jobs()
    assert set(jobs) == {"ready", "build"}
    assert all("environment" not in job for job in jobs.values())
    assert checkout_refs(jobs["ready"], "ready") == ["main"]
    look = str(steps(jobs["ready"], "ready")[-1]["run"])
    assert "HEAD_REPO" in look and "AUTHOR" in look and "SENDER" in look
    assert "needs.ready.outputs.host != ''" in expression(jobs["build"]["if"])

    # GitHub runs main's copy of this one. Every file it runs is main's too.
    publishing = by_name("site-preview-publish.yml")
    assert set(publishing.triggers()) == {"workflow_run", "schedule"}
    jobs = publishing.jobs()
    assert set(jobs) == {"ready", "publish", "sweep"}
    for name, job in jobs.items():
        assert checkout_refs(job, name) == ["main"]
        assert ("secrets." in str(job)) == ("environment" in job) == (name != "ready")
        for step in steps(job, name):
            assert "github.event" not in str(step.get("run", "")), name
    started = expression(jobs["ready"]["if"])
    assert "workflow_run.head_repository.full_name == github.repository" in started
    assert "workflow_run.conclusion == 'success'" in started
    look = str(steps(jobs["ready"], "ready")[-1]["run"])
    assert "guard.py main only-main:site-preview" in look
    publish, sweep = jobs["publish"], jobs["sweep"]
    for job in (publish, sweep):
        assert mapping(job["environment"], "environment")["name"] == "site-preview"
    assert expression(publish["if"]) == "needs.ready.outputs.number != ''"
    assert expression(sweep["if"]) == "needs.ready.outputs.sweep == 'true'"
    # The pull request's files land in the one folder that is uploaded, after main's tools are in
    # place, and the page's name comes from the number that GitHub gave.
    fetch = named(publish, "Fetch the finished files")
    assert mapping(fetch["with"], "download with")["path"] == "apps/web/free-preview/dist"
    assert in_order(
        publish, "Install the dependencies exactly as locked", "Fetch the finished files", "Publish"
    )
    put = named(publish, "Publish")
    assert mapping(put["env"], "publish env")["WORKER"] == (
        "globalens-pr-${{ needs.ready.outputs.number }}"
    )
    assert '--name "${WORKER}"' in str(put["run"])


def test_a_new_map_is_in_storage_before_a_pull_request_names_it() -> None:
    workflow = by_name("basemap-publish.yml")
    jobs = workflow.jobs()
    # A person starts it: the monthly schedule is on hold.
    assert set(workflow.triggers()) == {"workflow_dispatch"}
    assert set(jobs) == {"ready", "build", "publish", "propose"}
    assert jobs["propose"]["needs"] == "publish" and "if" not in jobs["propose"]
    # The job that can write to the repository has no key to storage, and the other way round.
    assert [name for name, job in jobs.items() if "secrets." in str(job)] == ["publish"]
    assert mapping(jobs["publish"]["environment"], "publish")["name"] == "production"
    assert "refs/heads/main" in str(steps(jobs["ready"], "ready")[-1]["run"])
