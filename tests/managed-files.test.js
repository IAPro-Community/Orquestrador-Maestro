"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { prune, snapshot, safeDestination, preserveUserFiles, inspectManagedFiles, refreshInstalledOverrides, userOverridePaths, main } = require("../scripts/managed-files");

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-managed-")));
  const source = path.join(root, "package");
  const target = path.join(root, "installed");
  fs.mkdirSync(source);
  fs.mkdirSync(target);
  return { root, source, target };
}

function write(root, rel, contents) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

function installPolicy(version, maxDirectories = 64) {
  return JSON.stringify({
    version,
    libraryRoots: { community: ".orquestrador/skill-library/community-skills" },
    nativeRoots: {
      codex: {
        path: ".codex/skills",
        maxDirectories,
        allowDirectories: ["orquestrador-maestro"]
      }
    }
  });
}

test("source-owned snapshot excludes user's custom files, including nested files", () => {
  const { source, target } = fixture();
  write(source, "rules.md", "managed");
  write(target, "rules.md", "managed");
  write(target, "WORKLOG.md", "personal");
  write(target, "templates/private.md", "private");
  snapshot(source, target);
  const manifest = JSON.parse(fs.readFileSync(path.join(target, "MANAGED_FILES.json"), "utf8"));
  assert.equal(manifest.version, 3);
  assert.deepEqual(Object.keys(manifest.files), ["rules.md"]);
  assert.equal(prune(source, target), 0);
  assert.equal(fs.readFileSync(path.join(target, "WORKLOG.md"), "utf8"), "personal");
});

test("a v1 manifest never triggers deletion during v3 migration", () => {
  const { source, target } = fixture();
  write(source, "rules.md", "managed");
  write(target, "rules.md", "managed");
  write(target, "WORKLOG.md", "custom");
  write(target, "MANAGED_FILES.json", JSON.stringify({
    version: 1, files: { "WORKLOG.md": { sha256: "0".repeat(64) } }
  }));
  assert.equal(prune(source, target), 0);
  assert.equal(fs.readFileSync(path.join(target, "WORKLOG.md"), "utf8"), "custom");
  snapshot(source, target);
  const manifest = JSON.parse(fs.readFileSync(path.join(target, "MANAGED_FILES.json"), "utf8"));
  assert.equal(manifest.version, 3);
  assert.equal(Object.hasOwn(manifest.files, "WORKLOG.md"), false);
});

test("v3 prunes only stale, unchanged, source-owned files", () => {
  const { source, target } = fixture();
  write(source, "legacy/old.md", "old release");
  write(target, "legacy/old.md", "old release");
  write(target, "legacy/user.md", "user file");
  snapshot(source, target);
  fs.rmSync(path.join(source, "legacy/old.md"));
  assert.equal(prune(source, target), 1);
  assert.equal(fs.existsSync(path.join(target, "legacy/old.md")), false);
  assert.equal(fs.readFileSync(path.join(target, "legacy/user.md"), "utf8"), "user file");
});

test("v3 does not delete user-modified managed content", () => {
  const { source, target } = fixture();
  write(source, "old.md", "shipped");
  write(target, "old.md", "shipped");
  snapshot(source, target);
  fs.rmSync(path.join(source, "old.md"));
  write(target, "old.md", "user edited");
  assert.equal(prune(source, target), 0);
  assert.equal(fs.readFileSync(path.join(target, "old.md"), "utf8"), "user edited");
});

test("v3 rejects traversal paths, symlinks and Windows-only separators", () => {
  const { root, target } = fixture();
  assert.equal(safeDestination(target, "../outside"), null);
  assert.equal(safeDestination(target, "nested\\outside"), null);
  assert.equal(safeDestination(target, "C:/windows"), null);
  const outside = path.join(root, "outside");
  fs.mkdirSync(outside);
  try {
    fs.symlinkSync(outside, path.join(target, "escape"), process.platform === "win32" ? "junction" : "dir");
    assert.equal(safeDestination(target, "escape/sensitive.md"), null);
  } catch (error) {
    if (process.platform !== "win32") throw error;
    // Restricted Windows hosts may lack permission to create symlinks/junctions.
  }
});


test("staged upgrade preserves user files listed by unsafe v1 manifests", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  fs.mkdirSync(staged);
  write(source, "rules.md", "v2 rules");
  write(staged, "rules.md", "v2 rules");
  write(target, "rules.md", "v1 rules");
  write(target, "WORKLOG.md", "user work");
  write(target, "templates/user.md", "user template");
  write(target, "MANAGED_FILES.json", JSON.stringify({
    version: 1, files: {
      "rules.md": { sha256: require("node:crypto").createHash("sha256").update("v1 rules").digest("hex") },
      "WORKLOG.md": { sha256: "0".repeat(64) },
      "templates/user.md": { sha256: "0".repeat(64) }
    }
  }));
  const result = preserveUserFiles(target, staged);
  assert.equal(result.preserved, 2);
  assert.equal(result.retired, 0);
  assert.equal(fs.readFileSync(path.join(staged, "WORKLOG.md"), "utf8"), "user work");
  assert.equal(fs.readFileSync(path.join(staged, "templates/user.md"), "utf8"), "user template");
  assert.equal(fs.readFileSync(path.join(staged, "rules.md"), "utf8"), "v2 rules");
  assert.equal(fs.readFileSync(path.join(target, "WORKLOG.md"), "utf8"), "user work");
});

test("staged upgrade migrates an untracked v1 skill policy to the packaged v2 contract", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  const artifacts = path.join(root, "backup", "update-artifacts");
  fs.mkdirSync(staged);
  write(source, "SKILL_INSTALL_POLICY.json", installPolicy(2));
  write(staged, "SKILL_INSTALL_POLICY.json", installPolicy(2));
  write(target, "SKILL_INSTALL_POLICY.json", installPolicy(1));

  const report = preserveUserFiles(target, staged, artifacts);

  assert.equal(JSON.parse(fs.readFileSync(path.join(staged, "SKILL_INSTALL_POLICY.json"), "utf8")).version, 2);
  assert.deepEqual(report.migratedPackageFiles, [{
    path: "SKILL_INSTALL_POLICY.json",
    fromVersion: 1,
    toVersion: 2
  }]);
  assert.equal(report.summary.migratedPackageFiles, 1);
  assert.equal(report.preservedUserFiles.includes("SKILL_INSTALL_POLICY.json"), false);
  assert.equal(report.unresolvedConflicts.some((entry) => entry.path === "SKILL_INSTALL_POLICY.json"), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, "SKILL_INSTALL_POLICY.json"), "utf8")).version, 1);
});

test("staged upgrade migrates a v1 skill policy even when v3 recorded it as an override", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  fs.mkdirSync(staged);
  write(source, "SKILL_INSTALL_POLICY.json", installPolicy(2));
  write(target, "SKILL_INSTALL_POLICY.json", installPolicy(1));
  snapshot(source, target);
  write(staged, "SKILL_INSTALL_POLICY.json", installPolicy(2));

  const report = preserveUserFiles(target, staged);

  assert.equal(JSON.parse(fs.readFileSync(path.join(staged, "SKILL_INSTALL_POLICY.json"), "utf8")).version, 2);
  assert.deepEqual(report.migratedPackageFiles, [{
    path: "SKILL_INSTALL_POLICY.json",
    fromVersion: 1,
    toVersion: 2
  }]);
  assert.equal(report.preservedManagedOverrides.some((entry) => entry.path === "SKILL_INSTALL_POLICY.json"), false);
});

test("staged upgrade still preserves a customized v2 skill policy", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  fs.mkdirSync(staged);
  write(source, "SKILL_INSTALL_POLICY.json", installPolicy(2));
  write(target, "SKILL_INSTALL_POLICY.json", installPolicy(2));
  snapshot(source, target);
  write(target, "SKILL_INSTALL_POLICY.json", installPolicy(2, 32));
  write(staged, "SKILL_INSTALL_POLICY.json", installPolicy(2));

  const report = preserveUserFiles(target, staged);

  assert.equal(JSON.parse(fs.readFileSync(path.join(staged, "SKILL_INSTALL_POLICY.json"), "utf8")).nativeRoots.codex.maxDirectories, 32);
  assert.equal(report.migratedPackageFiles.length, 0);
  assert.deepEqual(report.preservedManagedOverrides, [{ path: "SKILL_INSTALL_POLICY.json", upstreamCopy: null }]);
});

test("staged update keeps a customized managed file active and reports the upstream copy", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  const artifacts = path.join(root, "backup", "update-artifacts");
  fs.mkdirSync(staged);
  write(source, "rules.md", "old upstream rules");
  write(target, "rules.md", "old upstream rules");
  snapshot(source, target);
  write(target, "rules.md", "user customized rules");
  write(source, "rules.md", "new upstream rules");
  write(staged, "rules.md", "new upstream rules");

  const report = preserveUserFiles(target, staged, artifacts);
  assert.equal(fs.readFileSync(path.join(staged, "rules.md"), "utf8"), "user customized rules");
  assert.equal(fs.readFileSync(path.join(artifacts, "upstream-overrides", "rules.md"), "utf8"), "new upstream rules");
  assert.deepEqual(report.preservedManagedOverrides, [{ path: "rules.md", upstreamCopy: "upstream-overrides/rules.md" }]);
  snapshot(source, staged);
  assert.deepEqual(inspectManagedFiles(staged).customizations, ["rules.md"]);
  assert.deepEqual(inspectManagedFiles(staged).modified, []);
});

test("staged update preserves empty custom directories", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  fs.mkdirSync(staged);
  write(source, "rules.md", "upstream");
  write(target, "rules.md", "upstream");
  fs.mkdirSync(path.join(target, "user-empty", "nested"), { recursive: true });
  const report = preserveUserFiles(target, staged);
  assert.ok(fs.existsSync(path.join(staged, "user-empty", "nested")));
  assert.ok(report.preservedDirectories.includes("user-empty"));
  assert.ok(report.preservedDirectories.includes("user-empty/nested"));
});

test("staging omits only unchanged v2 managed files removed from the package", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  fs.mkdirSync(staged);
  write(source, "legacy/shipped.md", "shipped");
  write(target, "legacy/shipped.md", "shipped");
  write(source, "legacy/edited.md", "shipped");
  write(target, "legacy/edited.md", "shipped");
  snapshot(source, target);
  write(target, "legacy/edited.md", "user edited");
  write(target, "WORKLOG.md", "my notes");

  const result = preserveUserFiles(target, staged);
  assert.equal(result.retired, 1);
  assert.equal(result.preserved, 2);
  assert.equal(fs.existsSync(path.join(staged, "legacy/shipped.md")), false);
  assert.equal(fs.readFileSync(path.join(staged, "legacy/edited.md"), "utf8"), "user edited");
  assert.equal(fs.readFileSync(path.join(staged, "WORKLOG.md"), "utf8"), "my notes");
  // Failed validations / abandoned staged install cannot damage the live tree.
  assert.equal(fs.readFileSync(path.join(target, "legacy/shipped.md"), "utf8"), "shipped");
});

test("a legacy install without a manifest receives the new package files and keeps personal files", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  fs.mkdirSync(staged);
  // The old install has no ownership manifest at all, so no file can be
  // proven to belong to the package.
  write(source, "sync-skills.sh", "new package synchronizer\n");
  write(staged, "sync-skills.sh", "new package synchronizer\n");
  write(target, "sync-skills.sh", "old package synchronizer\n");
  // A personal file the package does not ship.
  write(target, "WORKLOG.md", "personal notes\n");

  const report = preserveUserFiles(target, staged, null, { stagedPackagePathsWin: true });

  assert.equal(
    fs.readFileSync(path.join(staged, "sync-skills.sh"), "utf8"),
    "new package synchronizer\n",
    "an outdated package file must not survive a legacy upgrade",
  );
  assert.equal(
    fs.readFileSync(path.join(staged, "WORKLOG.md"), "utf8"),
    "personal notes\n",
    "personal content must survive a legacy upgrade",
  );
  assert.equal(report.preservedUserFiles.includes("sync-skills.sh"), false);
  assert.ok(report.preservedUserFiles.includes("WORKLOG.md"));
});

test("a rollback stage never lets the older backup overwrite the current core file", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  fs.mkdirSync(staged);
  // Rollback copies an older backup into the stage. The current install is the
  // one being preserved, so the legacy package-path rule must not apply.
  write(staged, "version.txt", "before update\n");
  write(target, "version.txt", "after update\n");

  preserveUserFiles(target, staged);

  assert.equal(fs.readFileSync(path.join(staged, "version.txt"), "utf8"), "after update\n");
});

test("staged upgrade applies the new package file when the installer only rewrote placeholders", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  fs.mkdirSync(staged);
  // The installer substitutes {{USER_HOME}} and similar placeholders, so the
  // installed bytes differ from the source template by design.
  write(source, "hooks.md", "read {{USER_HOME}}/.orquestrador/rules.md\n");
  write(target, "hooks.md", "read /home/user/.orquestrador/rules.md\n");
  snapshot(source, target);

  const manifest = JSON.parse(fs.readFileSync(path.join(target, "MANAGED_FILES.json"), "utf8"));
  assert.ok(manifest.overrides["hooks.md"], "placeholder rewrite must be recorded as an override");

  // The next package version ships a different contract for the same file.
  write(staged, "hooks.md", "read {{USER_HOME}}/.orquestrador/rules.md\nroute explain --compact\n");

  const report = preserveUserFiles(target, staged);

  assert.equal(
    fs.readFileSync(path.join(staged, "hooks.md"), "utf8"),
    "read {{USER_HOME}}/.orquestrador/rules.md\nroute explain --compact\n",
  );
  assert.equal(report.preservedUserFiles.includes("hooks.md"), false);
  assert.equal(report.preservedManagedOverrides.some((entry) => entry.path === "hooks.md"), false);
});

test("staged upgrade still preserves a managed file the user edited after installation", () => {
  const { root, source, target } = fixture();
  const staged = path.join(root, "staged");
  fs.mkdirSync(staged);
  write(source, "hooks.md", "read {{USER_HOME}}/.orquestrador/rules.md\n");
  write(target, "hooks.md", "read /home/user/.orquestrador/rules.md\n");
  snapshot(source, target);

  // The user appends their own section after the installer ran.
  write(target, "hooks.md", "read /home/user/.orquestrador/rules.md\nmy customization\n");
  write(staged, "hooks.md", "read {{USER_HOME}}/.orquestrador/rules.md\nroute explain --compact\n");

  const report = preserveUserFiles(target, staged);

  assert.equal(
    fs.readFileSync(path.join(staged, "hooks.md"), "utf8"),
    "read /home/user/.orquestrador/rules.md\nmy customization\n",
  );
  assert.ok(report.preservedUserFiles.includes("hooks.md"));
});

// Runs one update the way the installer does: render the new package into a
// staging tree, preserve the user's files from the live tree, swap, snapshot.
function stagedUpdate(root, source, target, render, round) {
  const staged = path.join(root, `staged-${round}`);
  const artifacts = path.join(root, `backup-${round}`, "update-artifacts");
  fs.mkdirSync(staged);
  for (const [rel, contents] of Object.entries(render)) write(staged, rel, contents);
  const report = preserveUserFiles(target, staged, artifacts, { stagedPackagePathsWin: true });
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(staged, target);
  main(["snapshot", source, target, artifacts]);
  return report;
}

test("a customized managed file survives consecutive updates with no change in between (#103)", () => {
  const { root, source, target } = fixture();
  const rendered = "read /home/user/.orquestrador/rules.md\n";
  write(source, "rules.md", "read {{USER_HOME}}/.orquestrador/rules.md\n");
  write(target, "rules.md", rendered);
  snapshot(source, target);

  const customized = `${rendered}\n## Nota minha\n\nLinha de teste adicionada a mao.\n`;
  write(target, "rules.md", customized);

  for (const round of [1, 2, 3]) {
    const report = stagedUpdate(root, source, target, { "rules.md": rendered }, round);
    assert.equal(fs.readFileSync(path.join(target, "rules.md"), "utf8"), customized, `update ${round} must keep the customization`);
    assert.deepEqual(report.preservedManagedOverrides.map((entry) => entry.path), ["rules.md"], `update ${round} must report what it kept`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(target, "MANAGED_FILES.json"), "utf8"));
  assert.equal(manifest.overrides["rules.md"].userOverride, true);
  assert.deepEqual(inspectManagedFiles(target).customizations, ["rules.md"]);
});

test("a placeholder-only override is still replaced by the new package file after a kept customization elsewhere", () => {
  const { root, source, target } = fixture();
  write(source, "rules.md", "rules {{USER_HOME}}\n");
  write(source, "hooks.md", "hooks {{USER_HOME}}\n");
  write(target, "rules.md", "rules /home/user\n");
  write(target, "hooks.md", "hooks /home/user\n");
  snapshot(source, target);
  write(target, "rules.md", "rules /home/user\nmine\n");

  stagedUpdate(root, source, target, { "rules.md": "rules /home/user\n", "hooks.md": "hooks /home/user\n" }, 1);
  write(source, "hooks.md", "hooks {{USER_HOME}}\nnew contract\n");
  stagedUpdate(root, source, target, { "rules.md": "rules /home/user\n", "hooks.md": "hooks /home/user\nnew contract\n" }, 2);

  assert.equal(fs.readFileSync(path.join(target, "rules.md"), "utf8"), "rules /home/user\nmine\n");
  assert.equal(fs.readFileSync(path.join(target, "hooks.md"), "utf8"), "hooks /home/user\nnew contract\n");
  const manifest = JSON.parse(fs.readFileSync(path.join(target, "MANAGED_FILES.json"), "utf8"));
  assert.equal(manifest.overrides["hooks.md"].userOverride, undefined);
});

test("rollback keeps the user-override mark for the customizations it preserved", () => {
  const { root, source, target } = fixture();
  const stage = path.join(root, "rollback-stage");
  write(source, "rules.md", "upstream\n");
  write(target, "rules.md", "upstream\n");
  snapshot(source, target);
  fs.cpSync(target, stage, { recursive: true });
  write(target, "rules.md", "upstream\nmine\n");

  const report = preserveUserFiles(target, stage, path.join(root, "rollback-artifacts"));
  refreshInstalledOverrides(stage, userOverridePaths(report));

  const manifest = JSON.parse(fs.readFileSync(path.join(stage, "MANAGED_FILES.json"), "utf8"));
  assert.equal(fs.readFileSync(path.join(stage, "rules.md"), "utf8"), "upstream\nmine\n");
  assert.equal(manifest.overrides["rules.md"].userOverride, true);
});
