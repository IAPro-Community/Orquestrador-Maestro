"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

test("installer contract stays aligned with the published package", () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const powershellBootstrap = fs.readFileSync(path.join(ROOT, "scripts", "bootstrap-install.ps1"), "utf8");
  const shellBootstrap = fs.readFileSync(path.join(ROOT, "scripts", "bootstrap-install.sh"), "utf8");
  const packageVersion = packageJson.version;

  assert.match(packageVersion, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u);
  // The one-line installer is read from main: during a release candidate it keeps installing a stable version.
  const installed = [/\$packageVersion = "([^"]+)"/.exec(powershellBootstrap)[1], /PACKAGE_VERSION="([^"]+)"/.exec(shellBootstrap)[1]];
  assert.equal(installed[0], installed[1]);
  if (packageVersion.includes("-")) assert.match(installed[0], /^\d+\.\d+\.\d+$/u);
  else assert.equal(installed[0], packageVersion);
});

test("source installer excludes local runtime state", () => {
  const installer = fs.readFileSync(path.join(ROOT, "scripts", "install.ps1"), "utf8");

  assert.match(installer, /isLocalRuntime/);
  assert.match(installer, /relativeDirectory.*runtime/s);
  assert.match(installer, /ReparsePoint/);
  assert.match(installer, /Get-TreeFiles/);
});

test("published package carries the public catalog and refreshes its installed inventory", () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const powershellInstaller = fs.readFileSync(path.join(ROOT, "scripts", "install.ps1"), "utf8");
  const shellInstaller = fs.readFileSync(path.join(ROOT, "scripts", "install.sh"), "utf8");
  const publicManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "skill-library", "PUBLIC_SKILLS_MANIFEST.json"), "utf8"));
  const libraryManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "skill-library", "MANIFEST.json"), "utf8"));

  assert.ok(packageJson.files.includes("codex/skills/"));
  assert.ok(packageJson.files.includes("skill-library/PUBLIC_SKILLS_MANIFEST.json"));
  assert.ok(publicManifest.counts.uniqueSkills > 0);
  assert.equal(
    publicManifest.counts.uniqueSkills,
    libraryManifest.packages.publicCatalog.uniqueSkills
  );
  assert.match(powershellInstaller, /discover-skills\.js/u);
  assert.match(shellInstaller, /discover-skills\.js/u);
  assert.doesNotMatch(powershellInstaller, /plugins[\\/]cache/u);
  assert.doesNotMatch(shellInstaller, /plugins\/cache/u);
});

test("desktop notifications keep the notify API without relying on a consumer npm override", () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));
  assert.equal(packageJson.dependencies["node-notifier"], undefined);
  assert.equal(packageJson.overrides?.["node-notifier"], undefined);
  assert.deepEqual(Object.keys(lock.packages).filter(key => /node_modules\/(?:node-notifier|uuid)$/.test(key)), []);
  assert.equal(typeof require("../cli/desktop-notifier").notify, "function");
});


test("V1 core installer stages and validates the canonical bundle before publish", () => {
  const powershellInstaller = fs.readFileSync(path.join(ROOT, "scripts", "install.ps1"), "utf8");
  const shellInstaller = fs.readFileSync(path.join(ROOT, "scripts", "install.sh"), "utf8");

  for (const installer of [powershellInstaller, shellInstaller]) {
    assert.match(installer, /install-/u);
    assert.match(installer, /SKILLS_MANIFEST\.json/u);
    assert.match(installer, /manifest must be V3|manifest must be V3|manifest must be V3|manifest must be V3|manifest must be V3|must be V3/u);
    assert.match(installer, /native Skill Contract V2/u);
  }

  assert.match(shellInstaller, /mv "\$STAGED_ORQUESTRADOR" "\$TARGET_ORQUESTRADOR"/u);
  assert.match(powershellInstaller, /Move-Item -LiteralPath \$StagedOrquestrador -Destination \$TargetOrquestrador/u);
});
