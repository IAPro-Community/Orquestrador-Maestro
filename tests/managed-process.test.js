"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { signalManagedProcess } = require("../runtime/providers/managed-process");

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const waitFor = async (check, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (check()) return true; await new Promise(r => setTimeout(r, 50)); } return check(); };

// OpenCode 2.x starts its private server with setsid; a group signal alone leaves it orphaned.
test("a descendant that escaped the process group is killed with the managed process", { skip: process.platform !== "linux" }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-escape-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const marker = path.join(dir, "escaped.pid");
  const parent = `const {spawn}=require("node:child_process");const c=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{detached:true,stdio:"ignore"});require("node:fs").writeFileSync(${JSON.stringify(marker)},String(c.pid));setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ["-e", parent], { detached: true, stdio: "ignore" });
  assert.ok(await waitFor(() => fs.existsSync(marker) && fs.readFileSync(marker, "utf8")), "escaped server started");
  const escaped = Number(fs.readFileSync(marker, "utf8"));
  t.after(() => { try { process.kill(escaped, "SIGKILL"); } catch {} });
  const closed = new Promise(resolve => child.once("close", resolve));
  signalManagedProcess(child, "SIGKILL");
  await closed;
  assert.ok(await waitFor(() => !alive(escaped)), "escaped descendant must not survive");
});

test("a process that already exited is a no-op", async () => {
  const child = spawn(process.execPath, ["-e", ""], { detached: process.platform !== "win32", stdio: "ignore" });
  await new Promise(resolve => child.once("close", resolve));
  assert.doesNotThrow(() => signalManagedProcess(child, "SIGKILL"));
});

test("catalogue probes retain complete UTF-8, cap output, time out and report a missing executable distinctly", async () => {
  const { runProbe } = require("../runtime/providers/process-execution");
  const run = (code, options) => runProbe(process.execPath, ["-e",code], options);
  const ok = await run("process.stdout.write(Buffer.from([195]));setTimeout(()=>process.stdout.write(Buffer.from([167])),25)");
  assert.equal(ok.ok,true);
  assert.equal(ok.stdout,"ç");
  const large = await run("console.log('ç'.repeat(16))", {maxBytes:18});
  assert.equal(large.code,"OUTPUT_LIMIT");
  assert.equal(large.stdout,"");
  const slow = await run("setTimeout(()=>{},60000)",{timeoutMs:300});
  assert.equal(slow.code,"ETIMEDOUT");
  assert.equal((await runProbe("maestro-missing-in-test",[])).code,"ENOENT");
});
