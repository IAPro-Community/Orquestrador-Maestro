"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { notify } = require("../cli/desktop-notifier");

const payload = {title: "Maestro CLI", message: "Missão validada com sucesso! 🚀", sound: true};

test("headless, CI, remote and non-interactive runs never start a desktop process", async () => {
  let launches = 0;
  const run = () => { launches++; throw new Error("Unexpected desktop process"); };
  for (const [platform, env, interactive] of [
    ["linux", {}, true], ["linux", {CI: "true", DISPLAY: ":1"}, true],
    ["darwin", {SSH_CONNECTION: "remote"}, true], ["win32", {SESSIONNAME: "Services"}, true],
    ["win32", {}, false], ["darwin", {}, false], ["linux", {WAYLAND_DISPLAY: "display"}, false]
  ]) {
    assert.equal(await notify(payload, {platform, env, interactive, run}), false);
  }
  assert.equal(launches, 0);
});

test("the OS receives data apart from fixed scripts, never a shell command assembled from a message", async () => {
  const message = '$(echo example) `quoted` & "arg"\n--help';
  for (const [platform, env, program] of [
    ["linux", {DISPLAY: ":7"}, "notify-send"], ["darwin", {}, "osascript"],
    ["win32", {}, "powershell.exe"], ["linux", {WSL_DISTRO_NAME: "test"}, "powershell.exe"]
  ]) {
    let called = false;
    const run = (exe, args, options, callback) => {
      called = true;
      assert.equal(path.win32.basename(exe), program);
      assert.equal(options.shell, false);
      assert.ok(options.timeout > 0 && options.timeout <= 5000);
      if (program === "notify-send") {
        assert.deepEqual(args.slice(-3), ["--", payload.title, message]);
        assert.ok(args.some(arg => arg.includes("sound-name")));
      } else {
        assert.ok(!args.join(" ").includes(message));
        assert.equal(options.env.MAESTRO_NOTICE_BODY, message);
        assert.equal(options.env.MAESTRO_NOTICE_TITLE, payload.title);
      }
      callback(null);
    };
    assert.equal(await notify({...payload, message}, {platform, env, interactive: true, run}), true);
    assert.equal(called, true);
  }
});

test("notification failures and invalid input do not fail a mission", async () => {
  for (const run of [() => { throw new Error("spawn failed"); }, (...args) => args.at(-1)(new Error("timeout"))]) {
    assert.equal(await notify(payload, {platform: "darwin", interactive: true, env: {}, run}), false);
  }
  let launches = 0;
  const run = () => { launches++; throw new Error("invalid input"); };
  assert.equal(await notify({...payload, message: "bad\0data"}, {platform:"darwin", interactive:true, env:{}, run}), false);
  assert.equal(launches, 0);
});

if (process.platform !== "win32") {
  test("real execFile launches one fixture per completion without a notification daemon", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-notify-"));
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
    const out = path.join(dir, "requests");
    fs.writeFileSync(path.join(dir, "notify-send"), '#!/bin/sh\nprintf "%s\\n" "$@" >> "$HOME/requests"\n', {mode: 0o700});
    const env = {HOME: dir, PATH: dir, WAYLAND_DISPLAY: "fixture"};
    for (const message of [payload.message, "Missão concluída com falhas."]) {
      assert.equal(await notify({...payload, message}, {platform:"linux", interactive:true, env}), true);
    }
    const lines = fs.readFileSync(out, "utf8").trim().split("\n");
    assert.equal(lines.filter(line => line === payload.title).length, 2);
    assert.ok(lines.includes(payload.message));
    assert.ok(lines.includes("Missão concluída com falhas."));
  });
}
