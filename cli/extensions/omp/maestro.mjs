// OMP extension: Maestro as the orchestration authority, OMP as the host UI.
// No OMP inference, no second scheduler. While Maestro is active in this conversation, a tool_call hook
// applies deterministic extension-level policy (deny-listed shell commands, file writes outside the
// workspace) and appends bounded audit evidence. Plain OMP/native mode keeps OMP's own tools untouched.
// This is not host-level Governed or Goal integration; the host still owns the loop, tools and session.
// Text typed in the composer is a request to Maestro (unless the user chose plain OMP), so nobody has to
// learn a command or reaches the unconfigured host model.
import { randomUUID } from "node:crypto";
import settingsStore from "../../../runtime/interaction/orchestration-settings.js";
import { preferences } from "../../orchestration-menu.mjs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ask, clean } from "./screen.mjs";
import { FIX_LIMITS, runRequest } from "./run-view.mjs";
import { openMenu, pickAccount, pickOrchestration, configureOrchestration } from "./menu.mjs";
import guard from "../../../runtime/governance/tool-call-guard.js";
import ledger from "../../../runtime/governance/audit-ledger.js";

const worker = fileURLToPath(new URL("./worker.cjs", import.meta.url));
const catalogScript = fileURLToPath(new URL("./catalog.cjs", import.meta.url));
const defaultLaunch = (cwd) => spawn("node", [worker], { cwd, stdio: ["pipe", "pipe", "ignore"], shell: false });

// One JSON line from catalog.cjs; the catalog never prints provider output or credentials.
function defaultCatalog(args, { cwd, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("node", [catalogScript, ...args], { cwd, stdio: ["pipe", "pipe", "ignore"], shell: false });
    let out = "";
    child.stdout.on("data", chunk => { out += chunk; if (out.length > 1e6) child.kill(); });
    child.once("error", reject);
    child.once("close", () => {
      try {
        const parsed = JSON.parse(out.trim().split("\n")[0]);
        if (parsed?.error) reject(Object.assign(new Error(parsed.error.message), { code: parsed.error.code })); else resolve(parsed);
      } catch { reject(new Error("catálogo indisponível")); }
    });
    if (input !== undefined) child.stdin.end(input); else child.stdin.end();
  });
}

// Constructor seams are for offline tests; the default export is the public OMP factory.
export function createExtension(launch = defaultLaunch, catalog = defaultCatalog) {
  return function maestro(pi) {
    const control = {};   // control.cancel exists only while a request is running
    const details = {};   // last run, shown on demand in the menu
    let busy = false, cached, authorized = "", accounts = {};
    let fallback = randomUUID(), activeKey, asked = 0;
    const keyOf = ctx => settingsStore.conversationKey(ctx.cwd, "omp", ctx.sessionManager?.getSessionId?.() || fallback);
    function enter(ctx) {
      const key = keyOf(ctx);
      if (activeKey !== key) {
        activeKey = key;
        ++asked;
        cached = undefined;
        authorized = "";
        accounts = {};
        for (const k of Object.keys(details)) delete details[k];
      }
      return key;
    }
    pi.on("input", (event, ctx) => {
      const text = String(event.text ?? "").trim();
      if (busy) {
        if (text === "/maestro-cancel") control.cancel?.();
        else if (text) { ctx?.ui?.setEditorText?.(event.text); ctx?.ui?.notify?.("Aguarde a tarefa atual (Esc cancela). Seu texto foi mantido.", "info"); }
        return { handled: true };
      }
      // Commands (/), shell (!, $) and plain OMP mode keep OMP's own behaviour; everything else is a request.
      if (!text || /^[/!$]/.test(text) || event.source !== "interactive" || (cached?.active?.mode === "native" && !cached.settings && !cached.settingsError) || (ctx && !ready(ctx))) return;
      return { text: "/maestro " + text };
    });
    const ready = (ctx) => {
      const modes = ctx.sessionModes?.getState();
      const jobs = ctx.getAsyncJobSnapshot?.();
      return ctx.hasUI && ctx.mode === "tui" && ctx.agent?.kind === "main" &&
        ctx.isIdle() && !ctx.hasPendingMessages() && modes &&
        ["plan", "vibe", "precise", "goal", "loop"].every(key => modes[key]?.status === "inactive") &&
        (!jobs || (jobs.running.length === 0 && jobs.delivery.queued === 0 && !jobs.delivery.delivering));
    };
    pi.on("session_shutdown", () => control.cancel?.());
    pi.on("cache_warming_decision", () => busy ? { action: "stop" } : undefined);
    for (const event of ["session_before_switch", "session_before_branch", "session_before_tree"]) {
      pi.on(event, () => busy ? { cancel: true } : undefined);
    }

    // Extension-level policy only while Maestro is active (plain native OMP and unloaded state fail open).
    // Audit failures never break the host hook; blocked calls still return the policy reason.
    pi.on("tool_call", (event, ctx) => {
      if (!guard.isMaestroActive(cached)) return undefined;
      const workspacePath = ctx && typeof ctx.cwd === "string" ? ctx.cwd : "";
      let decision;
      try {
        decision = guard.evaluateToolCall({ toolName: event?.toolName, input: event?.input, workspacePath, active: true });
      } catch {
        return undefined;
      }
      if (workspacePath) {
        try { ledger.appendAuditEntry(workspacePath, decision); } catch { /* never break the host hook */ }
      }
      return decision.allow ? undefined : { block: true, reason: decision.reason || "Política do Maestro: chamada de ferramenta bloqueada." };
    });

    // Only the newest answer counts: a slow background refresh must not undo a choice made after it started.
    const state = async (ctx) => {
      const key = enter(ctx);
      const turn = ++asked;
      const next = { ...await catalog(["state", key], { cwd: ctx.cwd }), key };
      if (key === activeKey && (turn === asked || !cached)) { cached = next; showStatus(ctx); }
      return next;
    };
    const roles = () => [...new Set([cached?.current?.planner, cached?.current?.executor, cached?.current?.reviewer].filter(Boolean).map(role => {
      const [model, account] = clean(role).split(" @");
      const provider = model.split("/")[0];
      const used = accounts[provider] || account || cached.active.accounts?.[provider];
      return model.slice(provider.length + 1) + (used ? " (conta " + clean(used) + ")" : "");
    }))].join(" + ");
    const showStatus = ctx => {
      const settings = cached.settings;
      const status = cached.settingsError ? "Maestro · revise a configuração em /orquestrar" : settings
        ? "Maestro · Orquestrar · " + (settings.planner?.model || preferences[settings.preference]) + " → " +
          (settings.executor?.model || "econômico") + (settings.reviewer ? " · revisão " + settings.reviewer.model : "") + " · /orquestrar"
        : cached.active.mode === "native" ? "OMP puro · /maestro volta ao Maestro"
          : cached.profileError ? "Maestro · perfil indisponível"
          : "Maestro · " + (cached.active.mode === "plan" ? "só planejar · " : "") + roles();
      ctx.ui?.setStatus?.("maestro", status + (cached.pending ? cached.pending.invalid ? " · registro pendente inválido" : " · resultado pendente" : "") + " · /maestro abre o menu");
    };
    for (const event of ["session_start", "session_switch", "session_branch"]) {
      pi.on(event, async (_event, ctx) => {
        fallback = randomUUID();
        try {
          const s = await state(ctx);
          if (activeKey !== s.key) return;
          if (s.settingsError) ctx.ui?.notify?.(s.settingsError, "warning");
          else if (s.profileError && !s.settings && s.active.mode !== "native") ctx.ui?.notify?.(clean(s.profileError), "warning");
          else if (s.firstRun?.reason) ctx.ui?.notify?.("Maestro: " + clean(s.firstRun.reason), "warning");
          else if (s.settings || s.active.mode !== "native") ctx.ui?.notify?.(s.pending?.invalid ? "O registro de um resultado pendente não é mais válido. Abra /maestro para retirá-lo." : s.pending ? "Há um resultado esperando sua decisão: escreva um ajuste ou abra /maestro." : "Maestro pronto. Escreva o que você quer e tecle Enter.", "info");
        } catch (e) { ctx.ui?.notify?.(clean(e.message), "warning"); }
      });
    }
    async function configure(ctx, disable = false) {
      const key = enter(ctx);
      const draft = disable ? null : await configureOrchestration(ctx, catalog, accounts, cached?.settings || (cached?.settingsError ? { preference: "balanced" } : null));
      if (draft === undefined || activeKey !== key) return;
      const pending = cached?.pending;
      await catalog(["configure-chat", key], { cwd: ctx.cwd, input: JSON.stringify(draft) });
      authorized = "";
      const s = await state(ctx);
      ctx.ui.notify(s.settings ? "Orquestração ativa só nesta conversa. /orquestrar altera os modelos." :
        "Orquestração desativada." + (pending ? " Reative nesta conversa para rever o resultado pendente." : ""), "info");
    }
    // One visible explanation for anything that fails outside a run.
    const guarded = async (ctx, work) => {
      if (busy) return ctx.ui.notify("Aguarde a tarefa atual (Esc cancela).", "warning");
      if (!ready(ctx)) return ctx.ui.notify("O OMP está ocupado ou com um modo próprio ativo. Termine-o antes de usar o Maestro.", "warning");
      enter(ctx);
      busy = true; // reserved before any dialog: a repeated submission cannot launch twice
      try { await work(); }
      catch (error) { ctx.ui.notify("Maestro: " + (clean(error.message).slice(0, 200) || "falha inesperada"), "error"); }
      finally { busy = false; }
    };

    async function execute(ctx, start) {
      if (!cached) await state(ctx);
      if (cached.settingsError) {
        if (start.task) ctx.ui.setEditorText?.(start.task);
        return ctx.ui.notify(cached.settingsError, "warning");
      }
      const orchestrating = Boolean(cached.settings);
      if (cached.profileError && !orchestrating && !start.review) {
        if (start.task) ctx.ui.setEditorText?.(start.task);
        return ctx.ui.notify(clean(cached.profileError), "warning");
      }
      const fixing = !orchestrating && start.mode === "goal"; // "Tentar corrigir": its limits are on the button the user just chose
      if (orchestrating) start = { ...start, mode: "orchestrate", conversationKey: cached.key };
      if (orchestrating && !start.review) {
        const orchestrationProfile = await pickOrchestration(ctx, catalog, start.task, accounts, cached.settings);
        if (!orchestrationProfile) { ctx.ui.setEditorText?.(start.task); return; }
        start = { ...start, orchestrationProfile };
      } else if (!start.review && !fixing) {
        // Asked once per OMP session, and again only when the models or accounts change.
        const key = roles();
        if (authorized !== key) {
          const yes = await ask(ctx, { title: "Usar " + roles() + " nesta sessão?", lines: ["As tarefas consomem a cota dessa conta.", "A IA trabalha na cópia. Confira o diff antes de aplicar.",
            cached?.isolatedChecks === false ? "Sem isolamento de scripts. Autorize somente se confiar nos testes do projeto." : "Os testes rodam na cópia."],
            options: [{ key: "yes", label: "Sim, usar" }, { key: "no", label: "Não" }] });
          if (yes !== "yes") { if (start.task) ctx.ui.setEditorText?.(start.task); return; }
          authorized = key;
        }
      }
      // The worker runs exactly what the screen shows, even if another window changes the active profile meanwhile.
      const shown = !orchestrating && cached.current ? { profile: cached.current, accounts: cached.active.accounts || {} } : null;
      if (shown && !start.mode) start = { ...start, mode: cached.active.mode };
      const request = { ...start, ...(shown ? { shown } : {}), ...(fixing ? { autoContinue: true, limits: FIX_LIMITS } : {}), settings: cached.settings };
      for (;;) {
        const run = await runRequest({ ctx, pi, launch, control, details, start: { ...request, ...(!orchestrating && Object.keys(accounts).length ? { accounts } : {}) } });
        if (run.needsAccount) {
          const provider = run.result?.provider;
          const ref = provider && !orchestrating ? await pickAccount(ctx, catalog, { provider, title: "A conta atual do " + clean(provider) + " não está disponível. Continuar com qual?" }).catch(() => null) : null;
          if (ref) { accounts = { ...accounts, [provider]: ref }; authorized = roles(); continue; }
          run.explain();
        }
        state(ctx).catch(() => {}); // status bar only: the next request must not wait for it
        // The original request, word for word: the worker adds the test output, and permission to touch tests still
        // depends only on what the user wrote (a real model did try to rewrite the failing test instead).
        if (run.action === "fix") return execute(ctx, { task: run.task || start.task || "Corrija a alteração pendente", mode: "goal" });
        if (run.pending) ctx.ui.notify(run.action === "adjust" ? "Escreva o ajuste e tecle Enter: ele continua deste resultado." : "Resultado guardado. Escreva um ajuste ou abra /maestro para decidir.", "info");
        return;
      }
    }

    pi.registerCommand("orquestrar", {
      description: "Ativar, configurar ou desativar o orquestrador nesta conversa",
      handler: async (_args, ctx) => guarded(ctx, async () => {
        await state(ctx);
        return configure(ctx);
      })
    });
    pi.registerCommand("maestro-cancel", { description: "Cancelar a tarefa atual do Maestro (ou tecle Esc)", handler: async () => { control.cancel?.(); } });
    pi.registerCommand("maestro", {
      description: "Menu do Maestro: missão, modelos, conta, modo, desfazer, diagnóstico",
      handler: async (args, ctx) => guarded(ctx, async () => {
        const task = args.trim();
        if (!task) {
          return openMenu({ ctx, catalog, key: keyOf(ctx), state, details, actions: { configure: () => configure(ctx), disable: () => configure(ctx, true), refresh: () => state(ctx), notify: text => ctx.ui.notify(text, "info"),
            review: () => execute(ctx, { review: true }), mission: task => execute(ctx, { task }), setSessionAccount: ref => { accounts = { ...accounts, [ref.split(":")[0]]: ref }; } } });
        }
        if (task.length > 4000) { ctx.ui.setEditorText?.(task); return ctx.ui.notify("O pedido passou de 4000 caracteres; divida em partes.", "warning"); }
        await execute(ctx, { task });
      })
    });
  };
}
export default createExtension();
