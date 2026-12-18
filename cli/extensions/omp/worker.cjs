"use strict";
// Private, one-shot stdio transport; the existing task session owns every run.
const readline = require("node:readline");
const { createRuntimeApplication } = require("../../shared-context");
const { executeTaskSession, loadTaskProfile } = require("../../../runtime/interaction/task-session");

async function main() {
  const input = readline.createInterface({ input: process.stdin, terminal: false });
  const controller = new AbortController();
  const state = {};
  let answer, started = false, taskResolve;
  const taskPromise = new Promise(resolve => { taskResolve = resolve; });
  const stop = () => { controller.abort(); taskResolve(null); answer?.(false); };
  const emit = (type, data = {}) => process.stdout.write(JSON.stringify({ type, ...data }) + "\n");
  input.on("close", stop);
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  input.on("line", line => {
    if (line.length > 20000) return stop();
    let msg;
    try { msg = JSON.parse(line); } catch { return stop(); }
    if (msg?.type === "cancel") return stop();
    if (!started && msg?.type === "start" && typeof msg.task === "string" && msg.approved === true) {
      started = true; taskResolve(msg.task); return;
    }
    if (answer && msg?.type === "approval" && typeof msg.approved === "boolean") {
      const resolve = answer; answer = undefined; resolve(msg.approved); return;
    }
    stop();
  });
  let unsubscribe;
  try {
    const task = await taskPromise;
    if (!task || controller.signal.aborted) throw Object.assign(new Error(), { code: "SESSION_CANCELLED" });
    const profile = loadTaskProfile();
    const app = await createRuntimeApplication(process.cwd());
    unsubscribe = app.subscribe(event => {
      if (event.type === "verification.started") emit("stage", { stage: "verify" });
    });
    await executeTaskSession({
      app, projectPath: process.cwd(), profile, task, approvedPlannerUse: true,
      state, signal: controller.signal,
      approvePlan: (plan, commands) => new Promise(resolve => {
        if (controller.signal.aborted) return resolve(false);
        answer = resolve;
        emit("approval-required", { plan, checks: commands.map(c => c.command) });
      }),
      onStage: (stage, data) => {
        if (stage === "workspace") emit("workspace", { path: data.workspace });
        if (stage === "plan" || stage === "implement") emit("stage", { stage, provider: data.provider, model: data.model });
        if (stage === "result") emit("run", { stage: data.stage, id: data.result.run.id,
          status: data.result.run.status, observed: data.result.modelLock?.observed || [],
          verified: data.result.modelLock?.verified === true });
      }
    });
    emit("result", { ok: true, verification: state.implement.verification.status });
  } catch (error) {
    const code = typeof error.code === "string" && /^[A-Z][A-Z0-9_]{0,90}$/.test(error.code) ? error.code : "SESSION_ERROR";
    emit("result", { ok: false, code });
    process.exitCode = 1;
  } finally {
    unsubscribe?.();
    input.close();
    process.stdin.destroy();
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}
main().catch(() => { process.exitCode = 1; });
