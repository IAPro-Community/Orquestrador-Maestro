"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const repoRoot = path.resolve(__dirname, "..");
const cli = path.join(repoRoot, "bin", "orquestrador-maestro.js");
const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-route-cli-"));
test.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }));

function run(...args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: projectRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: path.join(repoRoot, ".test-home-router-v3"),
      USERPROFILE: path.join(repoRoot, ".test-home-router-v3")
    }
  });
}

test("route explain exposes Router v3 decision", () => {
  const result = run("route", "explain", "frontend-design");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Selected: skill-open-design-ui/u);
  assert.match(result.stdout, /Complexity:/u);
  assert.match(result.stdout, /Estimated context:/u);
});

test("route explain --json is machine readable", () => {
  const result = run("route", "explain", "--json", "ui-ux-pro-max");
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.routingVersion, 3);
  assert.equal(parsed.primarySkill.id, "skill-product-ux-architecture");
  assert.equal(parsed.complexity.level, "STANDARD");
});

test("route explain accepts explicit complexity override", () => {
  const result = run("route", "explain", "--json", "--complexity", "MICRO", "frontend-design");
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.complexity.level, "MICRO");
  assert.ok(parsed.complexity.evidence.some((item) =>
    item.kind === "explicit-override" && item.value === "MICRO"
  ));
});

test("route explain rejects invalid complexity override", () => {
  const result = run("route", "explain", "--complexity", "HUGE", "frontend-design");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /complexity override must be one of/u);
});


test("compact route exposes only selected skill paths and execution budget", () => {
  const result = run("route", "explain", "--compact", "--json", "frontend-design");
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.routingVersion, 3);
  assert.ok(parsed.skills.length >= 1);
  assert.ok(parsed.skills.every((skill) => typeof skill.id === "string" && typeof skill.path === "string"));
  assert.equal("rejected" in parsed, false);
  assert.equal("routingSignals" in parsed, false);
  assert.equal("intent" in parsed, false);
});

test("route explain reads observed feedback from the supplied project path", () => {
  const { recordRoutingObservation } = require("../runtime/planner/routing-feedback");
  const { projectIdForPath } = require("../runtime/application/maestro-application");
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-route-evidence-"));
  try {
    const projectId = projectIdForPath(project);
    recordRoutingObservation({
      projectRoot: project,
      projectId,
      outcome: {
        decision: {
          policy: { id: "evidence-based-model-routing-v1", fingerprint: "f".repeat(64) },
          selected: { provider: "claude", model: "claude-haiku-5-5" }
        },
        observed: { observedProvider: "claude", observedModel: "claude-haiku-5-5", match: true, modelVerified: true },
        outcome: "completed",
        resolutionValidated: true,
        tokens: 100,
        durationMs: 1000
      }
    });
    const result = run("route", "explain", "--json", "--project-path", project, "fix typo");
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.modelRouting.selected.provider, "claude");
    assert.equal(parsed.modelRouting.selected.model, "claude-haiku-5-5");
    assert.equal(parsed.modelRouting.evidence.observed.length, 1);
    assert.equal(typeof parsed.modelRouting.signals, "object");
    assert.equal("contextExtent" in parsed.modelRouting.signals, true);
    assert.equal("domain" in parsed.modelRouting.signals, true);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("route explain de-duplicates a recorded run that also exists in the RunStore", () => {
  const { recordRoutingObservation } = require("../runtime/planner/routing-feedback");
  const { projectIdForPath } = require("../runtime/application/maestro-application");
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-route-dedup-"));
  try {
    const projectId = projectIdForPath(project);
    fs.mkdirSync(path.join(project, ".orquestrador", "routing", projectId), { recursive: true });
    fs.writeFileSync(path.join(project, ".orquestrador", "routing", projectId, "routing-evidence.json"), JSON.stringify({ runs: [{ id: "run-dup", providerId: "claude", status: "completed", metadata: { cognitiveTelemetry: { model: "claude-haiku-5-5", resolution: { hardValidated: true } }, modelLock: { observed: ["claude-haiku-5-5"], verified: true } } }] }));
    recordRoutingObservation({ projectRoot: project, projectId, outcome: { runId: "run-dup", decision: { policy: { id: "evidence-based-model-routing-v1", fingerprint: "f".repeat(64) }, selected: { provider: "claude", model: "claude-haiku-5-5" } }, observed: { observedProvider: "claude", observedModel: "claude-haiku-5-5", match: true, modelVerified: true }, outcome: "completed", resolutionValidated: true, tokens: 100, durationMs: 1000 } });
    const result = run("route", "explain", "--json", "--project-path", project, "fix typo");
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.modelRouting.evidence.observed.length, 1);
  } finally { fs.rmSync(project, { recursive: true, force: true }); }
});
