// OMP extension: explicit command, no OMP inference, no agent tool override.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(new URL("./worker.cjs", import.meta.url));
const clean = (value) => String(value ?? "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");
const defaultLaunch = (cwd) => spawn("node", [worker], { cwd, stdio: ["pipe", "pipe", "ignore"], shell: false });

// Constructor seam is for offline tests; the default export is the public OMP factory.
export function createExtension(launch = defaultLaunch) {
  return function maestro(pi) {
    let active;
    const cancel = () => active?.cancel();
    pi.on("input", (event) => {
      if (!active) return;
      if (event.text.trim() === "/maestro-cancel") cancel();
      return { handled: true };
    });
    const ready = (ctx) => {
      const modes = ctx.sessionModes?.getState();
      const jobs = ctx.getAsyncJobSnapshot?.();
      return ctx.hasUI && ctx.mode === "tui" && ctx.agent?.kind === "main" &&
        ctx.isIdle() && !ctx.hasPendingMessages() && modes &&
        ["plan", "vibe", "precise", "goal", "loop"].every(key => modes[key]?.status === "inactive") &&
        (!jobs || (jobs.running.length === 0 && jobs.delivery.queued === 0 && !jobs.delivery.delivering));
    };
    pi.on("session_shutdown", cancel);
    pi.on("cache_warming_decision", () => active ? { action: "stop" } : undefined);
    for (const event of ["session_before_switch", "session_before_branch", "session_before_tree"]) {
      pi.on(event, () => active ? { cancel: true } : undefined);
    }
    pi.registerCommand("maestro-cancel", {
      description: "Cancelar a execução Maestro",
      handler: async () => { cancel(); }
    });
    pi.registerCommand("maestro", {
      description: "Planejar e implementar com o runtime Maestro (Neon → DeepSeek)",
      handler: async (args, ctx) => {
        if (!ready(ctx) || active) {
          ctx.ui.notify("Maestro requer TUI ociosa e sem fila.", "warning"); return;
        }
        const task = args.trim();
        if (!task || task.length > 4000) { ctx.ui.notify("Uso: /maestro <tarefa de até 4000 caracteres>", "warning"); return; }
        // Reserve before awaiting a dialog so repeated submissions cannot launch twice.
        let cancelled = false;
        let child;
        active = { cancel: () => { cancelled = true; if (child?.stdin.writable) child.stdin.write('{"type":"cancel"}\n'); } };
        let result, workspace = "", runs = [];
        let completion;
        try {
          if (!await ctx.ui.confirm("Maestro — Planejamento", "Autoriza Neon via agy? Pode consumir cota. Usará HEAD em worktree isolada.")) return;
          if (cancelled || !ready(ctx)) return;
          child = launch(ctx.cwd);
          child.stdin.on("error", () => { cancelled = true; });
          completion = new Promise(resolve => {
            child.once("error", () => resolve({ code: null, error: true }));
            child.once("close", code => resolve({ code }));
          });
          const send = (msg) => { if (child.stdin.writable) child.stdin.write(JSON.stringify(msg) + "\n"); };
          const lines = createInterface({ input: child.stdout });
          ctx.ui.setStatus("maestro", "Maestro: iniciando");
          send({ type: "start", task, approved: true });
          let approvedOnce = false;
          for await (const line of lines) {
            if (line.length > 50000) throw new Error("invalid frame");
            const msg = JSON.parse(line);
            if (msg.type === "workspace") {
              workspace = clean(msg.path);
              ctx.ui.setWidget("maestro", ["Worktree: " + workspace]);
            } else if (msg.type === "stage") {
              ctx.ui.setStatus("maestro", "Maestro: " + clean(msg.stage) + " " + clean(msg.model));
            } else if (msg.type === "run") {
              const row = clean(msg.stage) + ": " + clean(msg.status) + " | " + clean(msg.id) +
                " | " + clean(msg.observed?.join(", ")) + (msg.verified ? " [modelo confirmado]" : " [não confirmado]");
              runs.push(row);
              ctx.ui.setWidget("maestro", ["Worktree: " + workspace, ...runs]);
            } else if (msg.type === "approval-required") {
              if (approvedOnce) throw new Error("duplicate approval");
              approvedOnce = true;
              const p = msg.plan;
              const description = clean([p.objective, "Arquivos:", ...p.files, "Restrições:", ...p.constraints,
                "Aceite:", ...p.acceptanceCriteria, "Verificações:", ...msg.checks].join("\n"));
              const approved = !cancelled && await ctx.ui.confirm("Aprovar plano e execução DeepSeek (pode consumir cota)?", description);
              send({ type: "approval", approved: approved && !cancelled });
            } else if (msg.type === "result") {
              if (result) throw new Error("duplicate result");
              result = msg;
            } else throw new Error("unknown frame");
          }
          const exit = await completion;
          const ok = !cancelled && exit.code === 0 && result?.ok === true && result.verification === "passed" && runs.length === 2;
          const summary = ok ? "Maestro: concluído; verificações passaram." :
            "Maestro: bloqueado/cancelado — " + clean(result?.code || "TRANSPORT_FAILURE");
          // Display-only transcript: no task, prompt, plan, path or provider stdout in OMP context.
          pi.sendMessage({ customType: "maestro-run", content: [summary, ...runs].join("\n"),
            display: true, excludeFromContext: true }, { triggerTurn: false });
          ctx.ui.setWidget("maestro", [summary, ...(workspace ? ["Worktree: " + workspace] : []), ...runs]);
        } catch {
          cancel();
          child?.stdin.end();
          if (completion) await completion;
          ctx.ui.notify("Maestro: falha na integração; execução não validada.", "error");
        } finally {
          child?.stdin.end();
          ctx.ui.setStatus("maestro", undefined);
          active = undefined;
        }
      }
    });
  };
}
export default createExtension();
