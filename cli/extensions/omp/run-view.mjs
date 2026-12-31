// Runs one request through the Maestro worker and shows it: progress line, plan, answer and the final decision.
import { createInterface } from "node:readline";
import { createRequire } from "node:module";
import { ask, clean, colorDiff, parseKey } from "./screen.mjs";

const { hint } = createRequire(import.meta.url)("./hints.cjs");
export const STAGE_LABEL = { plan: "planejamento", implement: "implementação", review: "revisão" };
const STEP_NAME = { plan: "Plano", implement: "Edição", verify: "Testes", review: "Revisão" };
const WORDS = { completed: "concluído", failed: "falhou", cancelled: "cancelado", running: "em execução", needs_attention: "requer revisão",
  direct: "estratégia direta", planned: "com plano", maestro: "automático", plan: "só plano", goal: "correção", orchestrate: "orquestração", review: "revisão", "n/a": "" };
export const label = value => WORDS[value] ?? clean(value);
export const FIX_LIMITS = { maxIterations: 3, maxCalls: 6 };
const RETRY_ACCOUNT = new Set(["ACCOUNT_EXHAUSTED", "ACCOUNT_UNAVAILABLE", "ACCOUNT_AUTH_REQUIRED", "ACCOUNT_NOT_FOUND", "PROVIDER_QUOTA_OR_RATE_LIMIT", "PROVIDER_AUTH_REQUIRED"]);
const qualified = (provider, model) => { const m = clean(model); return m.startsWith(clean(provider) + "/") ? m : clean(provider) + "/" + m; };
const fileList = files => files.map(f => clean(f.path) + (f.added == null ? " (binário)" : " +" + Number(f.added) + " -" + Number(f.removed)));
export const planLines = p => [clean(p.objective), "", ...(p.steps?.length ? ["Passos:", ...p.steps.map((s, i) => "  " + (i + 1) + ". " + clean(s)), ""] : []),
  "Arquivos:", ...p.files.map(f => "  " + clean(f) + (p.create?.includes(f) ? " (novo)" : p.tests?.includes(f) ? " (teste)" : "")),
  ...(p.constraints?.length ? ["Restrições:", ...p.constraints.map(c => "  " + clean(c))] : []), ...(p.acceptanceCriteria?.length ? ["Pronto quando:", ...p.acceptanceCriteria.map(c => "  " + clean(c))] : []),
  ...(p.failureEvidence ? ["Diagnóstico enviado com a correção:", ...clean(p.failureEvidence.excerpt).split("\n")] : [])];

// Projects Maestro stages into the OMP Agent Hub through ctx.startAgent. Display only: the agent body
// stays pending and is ended with close() so OMP never delivers a "job completed" notice to the host
// model (a normal return costs one extra host inference turn; measured in tests/e2e).
function createHub(ctx, onCancel) {
  let current;
  const end = async () => {
    const stage = current;
    current = undefined;
    if (stage) await stage.started?.close().catch(() => {});
  };
  return {
    async begin(stage, { provider, model, session, account }) {
      await end();
      if (typeof ctx.startAgent !== "function") return;
      const entry = {};
      try {
        entry.started = await ctx.startAgent({
          name: "maestro-" + stage,
          agent: "maestro:" + stage,
          description: [STAGE_LABEL[stage], qualified(provider, model), account && "conta " + clean(account), session && "sessão " + session].filter(Boolean).join(" · "),
          // Hub transcripts are persisted by OMP: the task text and plan must not be written there.
          task: "Estágio de " + STAGE_LABEL[stage] + " controlado pelo Maestro" + (session ? " (sessão " + session + ")" : "") + ".",
          model: qualified(provider, model),
          onMessage: () => { throw new Error("Agente controlado pelo Maestro; tecle Esc na conversa principal para interromper."); }
        }, agent => new Promise(() => {
          entry.agent = agent;
          agent.signal.addEventListener("abort", () => { if (current === entry) onCancel(); }, { once: true });
        }));
        current = entry;
        entry.agent?.setActivity(STAGE_LABEL[stage] + " em andamento");
      } catch {
        // Hub projection is optional: a refused agent (job limit, duplicate id) must not stop the run.
      }
    },
    activity(text) { current?.agent?.setActivity(clean(text)); },
    end
  };
}

// "✔ Plano   ● editando form.js (12s)   ○ Testes      Esc cancela"
export function createProgress(ctx, now = Date.now) {
  let steps = ["plan", "implement", "verify"], current = -1, since = now(), activity = "", prefix = "", note = "", meta = [];
  const draw = () => ctx.ui.setWidget("maestro", [
    (prefix ? prefix + "   " : "") + steps.map((step, index) => index < current ? "✔ " + STEP_NAME[step]
      : index === current ? "● " + (activity || STEP_NAME[step]) + " (" + Math.max(0, Math.round((now() - since) / 1000)) + "s)" : "○ " + STEP_NAME[step]).join("   ") + "      Esc cancela",
    ...(note ? [note] : []), ...meta]);
  const timer = setInterval(draw, 1000);
  timer.unref?.();
  return {
    draw,
    set({ direct, planOnly }) { steps = planOnly ? ["plan"] : direct ? ["implement", "verify"] : ["plan", "implement", "verify"]; draw(); },
    stage(name) { if (!steps.includes(name)) steps.push(name); current = steps.indexOf(name); since = now(); activity = ""; draw(); },
    activity(text) { activity = clean(text); draw(); },
    step(index, total) { prefix = "Passo " + index + "/" + total; draw(); },
    note(text) { note = clean(text).slice(0, 200); draw(); },
    // Routing shown only as reported by the worker; nothing is invented for missing fields.
    harness({ provider, model, account } = {}) {
      meta = meta.filter(line => !line.startsWith("Harness: "));
      const text = [provider, model, account].filter(Boolean).map(clean).join(" · ");
      if (text) meta.push("Harness: " + text);
      draw();
    },
    tokens(usage) {
      meta = meta.filter(line => !line.startsWith("Tokens: "));
      if (usage && (usage.input != null || usage.output != null))
        meta.push("Tokens: entrada " + (usage.input ?? "?") + " · saída " + (usage.output ?? "?") + (usage.cached ? " · cache " + usage.cached : ""));
      draw();
    },
    strategy(text) {
      meta = meta.filter(line => !line.startsWith("Estratégia: "));
      if (text) meta.unshift("Estratégia: " + clean(text));
      draw();
    },
    stop() { clearInterval(timer); ctx.ui.setWidget("maestro", undefined); }
  };
}

// Resolves with { result, code, provider } — code is null on success. `control.cancel` is set while a run is active.
export async function runRequest({ ctx, pi, launch, start, control, details }) {
  const started = Date.now();
  let cancelled = false, child, completion, result, workspace = "", dialog = false, answer = "";
  const runs = [];
  control.cancel = () => { cancelled = true; if (child?.stdin.writable) child.stdin.write('{"type":"cancel"}\n'); };
  const hub = createHub(ctx, () => control.cancel?.());
  const progress = createProgress(ctx);
  const offKeys = ctx.ui.onTerminalInput?.(data => {
    if (dialog || parseKey(data) !== "escape") return undefined;
    progress.note("Cancelando…"); control.cancel?.();
    return { consume: true };
  });
  const show = async (view) => { dialog = true; try { return cancelled ? undefined : await ask(ctx, view); } finally { dialog = false; } };
  const post = (text, customType = "maestro") => pi.sendMessage({ customType, content: text, display: true, excludeFromContext: true }, { triggerTurn: false });
  let failure = null;
  try {
    child = launch(ctx.cwd);
    child.stdin.on("error", () => { cancelled = true; });
    completion = new Promise(resolve => {
      child.once("error", () => resolve({ code: null }));
      child.once("close", code => resolve({ code }));
    });
    const send = (msg) => { if (child.stdin.writable) child.stdin.write(JSON.stringify(msg) + "\n"); };
    if (!start.review) progress.draw();
    send({ type: "start", approved: true, ...start });
    for await (const line of createInterface({ input: child.stdout })) {
      if (line.length > 2e6) throw new Error("invalid frame");
      const msg = JSON.parse(line);
      if (msg.type === "workspace") workspace = clean(msg.path);
      else if (msg.type === "strategy") { progress.set({ direct: msg.strategy === "direct", planOnly: msg.mode === "plan" }); progress.strategy(label(msg.strategy)); }
      else if (msg.type === "activity") { progress.activity(msg.text); hub.activity(msg.text); }
      else if (msg.type === "step") progress.step(Number(msg.index), Number(msg.total));
      else if (msg.type === "plan") progress.note("Plano: " + msg.plan.objective + " · " + msg.plan.files.join(", "));
      else if (msg.type === "stage") {
        progress.stage(msg.stage);
        progress.harness(msg);
        if (STAGE_LABEL[msg.stage]) await hub.begin(msg.stage, { provider: msg.provider, model: msg.model, session: workspace.split(/[\\/]/).at(-1), account: msg.account });
        else hub.activity("testes do projeto em andamento");
      } else if (msg.type === "run") {
        const tokens = msg.usage && (msg.usage.input != null || msg.usage.output != null) ? " · tokens: entrada " + (msg.usage.input ?? "?") + ", saída " + (msg.usage.output ?? "?") + (msg.usage.cached ? ", cache " + msg.usage.cached : "") : "";
        runs.push((STAGE_LABEL[msg.stage] || clean(msg.stage)) + ": " + label(msg.status) + " · " + clean(msg.observed?.join(", ")) + (msg.verified ? " (modelo confirmado)" : " (modelo NÃO confirmado)") + tokens + " · " + clean(msg.id));
        progress.tokens(msg.usage);
        hub.activity(clean(msg.stage) + " " + clean(msg.status) + " · " + (msg.verified ? "modelo confirmado: " + clean(msg.observed?.join(", ")) : "modelo NÃO confirmado"));
      } else if (msg.type === "answer") answer = clean(msg.text);
      else if (msg.type === "plan-ready") {
        // Shown only here: a plan is never written to the OMP transcript.
        await show({ title: "Plano pronto (nada foi alterado)", lines: planLines(msg.plan), options: [{ key: "close", label: "Fechar" }] });
      } else if (msg.type === "clarification-required") {
        dialog = true;
        try {
          const reply = cancelled ? "" : await ctx.ui.input("Planejador · " + clean(msg.question), "Até 1000 caracteres, sem credenciais. Esc para parar.");
          send({ type: "clarification", answer: cancelled ? "" : reply?.trim() || "" });
        } finally { dialog = false; }
      } else if (msg.type === "approval-required") {
        const yes = await show({ title: "Revise o plano antes de continuar", options: [{ key: "yes", label: "Executar" }, { key: "no", label: "Cancelar" }],
          lines: [...(msg.checks.length && msg.isolatedChecks === false ? ["Os scripts terão suas permissões locais. Só execute em projeto de confiança."] : []),
            ...planLines(msg.plan), ...(start.mode === "orchestrate" && msg.checks.length ? ["Verificações:", ...msg.checks.map(clean)] : []),
            ...(msg.plan.tests?.length ? ["", "Atenção: testes serão alterados, então eles deixam de ser uma prova independente."] : []),
            ...(msg.checks.length ? [] : ["", "Atenção: este projeto não tem testes; confira o diff no final."])] });
        send({ type: "approval", approved: yes === "yes" && !cancelled });
      } else if (msg.type === "continue-required") {
        const replan = start.mode === "orchestrate";
        const again = await show({ title: "Tentativa " + Number(msg.iteration) + (replan ? " bloqueada" : " não passou nos testes"),
          lines: replan ? [hint(msg.failure || msg.reason).what, "Chamadas restantes: " + msg.callsRemaining, "Replanejar usa cota. Você poderá revisar o novo plano."] : [],
          options: [{ key: "yes", label: replan ? "Replanejar" : "Tentar de novo" },
            ...(msg.diagnostic ? [{ key: "view", label: "Ver falha" }] : []), { key: "no", label: "Parar" }],
          body: clean(msg.diagnostic).split("\n") });
        send({ type: "continue", approved: again === "yes" && !cancelled });
      } else if (msg.type === "review-blocked") {
        progress.stop();
        const findings = msg.findings.map(item => "• " + clean(item));
        await show({
          title: "O revisor pediu mudanças",
          lines: ["Esta proposta foi bloqueada. Nada foi aplicado.", ...findings.slice(0, 3).map(line => line.slice(0, 180))],
          options: [{ key: "view", label: "Ver diff" }, { key: "close", label: "Fechar" }],
          body: [...findings, "", ...(msg.patch ? colorDiff(msg.patch) : ["Diff indisponível."]), ...(msg.truncated ? ["(diff truncado)"] : [])]
        });
      } else if (msg.type === "decision-required") {
        progress.stop();
        const files = fileList(msg.files);
        details.files = files;
        const verdict = msg.reviewMissing ? "✖ Este projeto exige revisão independente e este resultado não foi revisado. Aplicação bloqueada." : msg.patchTruncated ? "Diff grande, binário ou fora de UTF-8. Aplicação bloqueada." : msg.failed ? "✖ Os testes do projeto falharam." : msg.verified ? "✔ Os testes do projeto passaram." : "! Sem testes: confira o diff antes de aplicar.";
        const action = await show({
          title: msg.failed ? "A alteração foi feita, mas os testes falharam" : "Pronto",
          lines: [files.length + " arquivo(s) alterado(s) · nada aplicado ainda",
            "", "Evidência", verdict, ...(msg.testsChanged ? ["! Testes foram alterados nesta tarefa: eles não são prova independente."] : []),
            ...files.slice(0, 20).map(f => "  " + f), ...(files.length > 20 ? ["  … e mais " + (files.length - 20)] : []),
            "", "Seu projeto só muda se você aplicar. Nada é commitado."],
          options: [{ heading: "Decisão" }, ...(msg.patchTruncated || (msg.reviewMissing && !msg.failed)
            ? [{ key: "view", label: msg.patchTruncated ? "Ver diff parcial" : "Ver diff", desc: msg.patchTruncated ? "Rolagem do que coube na cópia" : "Abre o diff completo com rolagem" }, { key: "adjust", label: "Pedir ajuste", desc: "Volta ao planejador com sua instrução" }, { key: "discard", label: "Descartar", desc: "Remove a cópia sem tocar no projeto" }]
            : msg.failed
            ? [{ key: "fix", label: "Tentar corrigir (até " + FIX_LIMITS.maxIterations + " tentativas, " + FIX_LIMITS.maxCalls + " chamadas)" }, { key: "view", label: "Ver diff" }, { key: "discard", label: "Descartar", desc: "Remove a cópia sem tocar no projeto" }]
            : [{ key: "apply", label: "Aplicar no projeto", desc: "Aplica o diff e registra a reversão" }, { key: "view", label: "Ver diff", desc: "Abre o diff completo com rolagem" }, { key: "adjust", label: "Pedir ajuste", desc: "Volta ao planejador com sua instrução" }, { key: "discard", label: "Descartar", desc: "Remove a cópia sem tocar no projeto" }])],
          start: !msg.patchTruncated && !msg.failed && !msg.verified ? 1 : 0, escape: "decide depois",
          body: [...colorDiff(msg.patch), ...(msg.patchTruncated ? ["", "(diff grande: o restante está em " + clean(msg.workspace) + ")"] : [])]
        });
        send({ type: "decision", action: action || "later" });
      } else if (msg.type === "result") {
        if (result) throw new Error("duplicate result");
        result = msg;
      } else throw new Error("unknown frame");
    }
    const exit = await completion;
    if (cancelled) failure = "SESSION_CANCELLED";
    else if (!result) failure = "TRANSPORT_FAILURE";
    else if (!result.ok || exit.code !== 0) failure = result.code || "SESSION_ERROR";
  } catch {
    control.cancel?.();
    child?.stdin.end();
    if (completion) await completion;
    failure = "TRANSPORT_FAILURE";
  } finally {
    offKeys?.();
    progress.stop();
    await hub.end();
    child?.stdin.end();
    control.cancel = undefined;
  }
  Object.assign(details, { runs, workspace, mode: result?.mode, strategy: result?.strategy, level: result?.level, iterations: result?.iterations?.length, code: failure, reason: result?.message });
  // Shown once the run is over: whoever answers right away must find Maestro ready for the next request.
  if (answer && !cancelled) post(answer, "Maestro");
  const applied = result?.applied;
  const seconds = Math.round((Date.now() - started) / 1000) + "s";
  const say = (code, icon = "✖") => { const h = hint(code, { provider: result?.provider }); return icon + " " + h.what + "\n  " + h.action; };
  if (applied?.kept) post("Cópia editada depois do resultado. As edições extras não foram aplicadas e continuam em " + clean(applied.kept.join(", ")));
  if (applied?.ok) {
    const undo = applied.undoAvailable === true ? " · reversão disponível" : applied.undoAvailable === false ? " · reversão indisponível; inspecione manualmente" : "";
    post("✔ Aplicado no projeto: " + (details.files || []).join(", ") + (result.verification === "passed" ? " · testes passaram" : result.verification === "unverified" ? " · sem testes" : "") + undo + " · " + seconds);
  }
  else if (applied && applied.code !== "APPLY_PENDING") post(say(applied.code, applied.code === "APPLY_DECLINED" ? "–" : "✖"));
  else if (failure && !applied && !(RETRY_ACCOUNT.has(failure))) post(say(failure) + (failure === "SESSION_CANCELLED" ? "" : " (" + clean(failure) + ")"));
  return { result, code: failure, needsAccount: !applied && RETRY_ACCOUNT.has(failure), explain: () => post(say(failure) + " (" + clean(failure) + ")"), action: applied?.action, task: applied?.task, pending: applied?.code === "APPLY_PENDING" || ["APPLY_STALE", "APPLY_INCOMPLETE_DIFF", "APPLY_VERIFICATION_FAILED", "APPLY_REVIEW_REQUIRED", "APPLY_LOCAL_CHANGES", "APPLY_CONFLICT", "APPLY_FAILED"].includes(applied?.code) };
}
