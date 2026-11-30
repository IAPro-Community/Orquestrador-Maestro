"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { resolveUpdateTarget, compareVersions } = require("../orquestrador/lib/npm-version");

const NAME = "@iapro/orquestrador-maestro-cli";

function registry(responses) {
  const calls = [];
  const runNpm = (args) => {
    const spec = args[1];
    calls.push(spec);
    const response = responses[spec];
    if (response === undefined) return { status: 1, stderr: "npm error code E404" };
    return { status: 0, stdout: JSON.stringify(response) };
  };
  return { runNpm, calls };
}

test("stable installations track the latest channel", () => {
  const { runNpm, calls } = registry({ [`${NAME}@latest`]: "1.2.0" });
  const target = resolveUpdateTarget({ name: NAME, version: "1.1.1", runNpm });
  assert.deepEqual(target, { spec: `${NAME}@latest`, channel: "latest", version: "1.2.0" });
  assert.deepEqual(calls, [`${NAME}@latest`]);
});

test("a release candidate is promoted to the matching stable release", () => {
  const { runNpm, calls } = registry({
    [`${NAME}@latest`]: "1.2.0",
    [`${NAME}@next`]: "1.2.0-rc.4"
  });
  const target = resolveUpdateTarget({ name: NAME, version: "1.2.0-rc.4", runNpm });
  assert.deepEqual(target, {
    spec: `${NAME}@latest`,
    channel: "latest",
    version: "1.2.0",
    promotedFrom: "next"
  });
  assert.deepEqual(calls, [`${NAME}@latest`]);
});

test("a release candidate stays on its channel while the stable release is older", () => {
  const { runNpm, calls } = registry({
    [`${NAME}@latest`]: "1.1.1",
    [`${NAME}@next`]: "1.2.0-rc.4"
  });
  const target = resolveUpdateTarget({ name: NAME, version: "1.2.0-rc.4", runNpm });
  assert.deepEqual(target, { spec: `${NAME}@next`, channel: "next", version: "1.2.0-rc.4" });
  assert.deepEqual(calls, [`${NAME}@latest`, `${NAME}@next`]);
});

test("promotion never crosses a release line", () => {
  const { runNpm } = registry({
    [`${NAME}@latest`]: "2.0.0",
    [`${NAME}@next`]: "1.2.0-rc.4"
  });
  const target = resolveUpdateTarget({ name: NAME, version: "1.2.0-rc.4", runNpm });
  assert.equal(target.channel, "next");
  assert.equal(target.spec, `${NAME}@next`);
  assert.equal(target.promotedFrom, undefined);
});

test("alpha and beta channels are never promoted to stable", () => {
  for (const [version, channel] of [["1.3.0-beta.1", "beta"], ["1.4.0-alpha.2", "alpha"]]) {
    const { runNpm } = registry({
      [`${NAME}@latest`]: "1.2.0",
      [`${NAME}@${channel}`]: version
    });
    const target = resolveUpdateTarget({ name: NAME, version, runNpm });
    assert.equal(target.channel, channel);
    assert.equal(target.spec, `${NAME}@${channel}`);
    assert.equal(target.promotedFrom, undefined);
  }
});

test("an unreachable registry falls back to the installed channel without failing", () => {
  const runNpm = () => ({ error: new Error("timeout") });
  const target = resolveUpdateTarget({ name: NAME, version: "1.2.0-rc.4", runNpm });
  assert.deepEqual(target, { spec: `${NAME}@next`, channel: "next", version: "1.2.0-rc.4" });
});

test("compareVersions follows semantic version precedence", () => {
  assert.equal(compareVersions("1.2.0", "1.2.0-rc.4"), 1);
  assert.equal(compareVersions("1.2.0-rc.4", "1.2.0"), -1);
  assert.equal(compareVersions("1.2.0-rc.4", "1.2.0-rc.4"), 0);
  assert.equal(compareVersions("1.2.0-rc.4", "1.2.0-rc.10"), -1);
  assert.equal(compareVersions("1.10.0", "1.9.0"), 1);
});
