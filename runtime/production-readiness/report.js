"use strict";
// The mission's outcome for people, built only from the record. What was not proven is said as such.
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");
const { isOpen } = require("./verdict");

const VERDICT = { GO: "GO — todos os gates obrigatórios têm prova e a revisão independente não deixou impedimento",
  GO_CONDITIONAL: "GO CONDICIONAL — nada reprovado, mas falta prova externa ou há risco aceito por uma pessoa", NO_GO: "NO-GO — há impedimento ou falta a revisão independente" };
const STATUS = { passed: "aprovado", failed: "REPROVADO", unproven: "sem prova", attested: "confirmado por pessoa" };
const ITEM = { open: "aberto", in_progress: "em andamento", fixed: "corrigido, falta revisão", resolved: "resolvido", stuck: "sem solução nas tentativas permitidas", waiting_human: "espera uma pessoa",
  accepted: "risco aceito por uma pessoa", disputed: "contestado, falta revisão", dismissed: "descartado pelo revisor", recorded: "registrado, fora do escopo desta missão" };
const text = (value, maxChars = 300) => sanitizeDiagnostic(String(value ?? ""), { maxChars }).replaceAll("|", "\\|");

function renderReport(missionId, state) {
  const { config, usage } = state, verdict = state.verdict?.verdict ?? "NO_GO";
  const gate = entry => {
    const result = state.gates[entry.id];
    return "| " + text(entry.title, 120) + " (`" + entry.id + "`) | " + (entry.required ? "sim" : "não") + " | " + (STATUS[result?.status] || "não executado") + " | " + (result?.command ? "`" + text(result.command, 120) + "`" : text(result?.detail ?? "—", 160)) + " |";
  };
  const item = entry => "- **" + entry.id + "** [" + entry.severity + "] " + text(entry.title, 160) + " — " + ITEM[entry.status] +
    (entry.attempts.length ? "; tentativas que falharam: " + entry.attempts.map(attempt => attempt.failure).join(", ") : "") +
    (entry.regressionProof === true ? "; o teste novo falha sem a correção" : entry.regressionProof === false ? "; **o teste novo passa mesmo sem a correção**" : "");
  const open = state.items.filter(isOpen), closed = state.items.filter(entry => !isOpen(entry));
  return ["# Prontidão para produção", "", "**" + VERDICT[verdict] + "**", "", "- Missão: `" + missionId + "`", "- Perfil: " + config.profileTitle, "- Fase: " + state.phase + (state.reason ? " (`" + state.reason + "`)" : ""),
    "- Commit avaliado: `" + (state.verdict?.head ?? "—") + "`", "- Próxima ação: " + text(state.nextAction),
    "- Uso: " + usage.calls + " de " + config.budget.maxProviderCalls + " chamadas, " + Math.round(usage.elapsedMs / 60000) + " min, " + (usage.inputTokens + usage.outputTokens) + " tokens informados" +
      (usage.unmeasuredCalls ? " (" + usage.unmeasuredCalls + " chamadas sem medição)" : "") + ", US$ " + usage.costUSD.toFixed(4) + " informados pelos harnesses", "",
    "## Gates", "", "| Gate | Obrigatório | Resultado | Prova |", "| --- | --- | --- | --- |", ...config.gates.filter(entry => entry.required || state.gates[entry.id]).map(gate), "",
    "## Pendências", "", ...(open.length ? open.map(item) : ["Nenhuma."]), "", "## Tratados ou registrados", "", ...(closed.length ? closed.map(item) : ["Nenhum."]), "",
    "## Rodadas", "", "| Rodada | Veredito | Gates reprovados | Achados bloqueantes | Chamadas |", "| --- | --- | --- | --- | --- |",
    ...state.rounds.map(round => "| " + [round.round, round.verdict, round.failed.length, round.blocking.length, round.calls].join(" | ") + " |"), "",
    "## Decisões", "", ...state.decisions.map(entry => "- Rodada " + entry.round + ": " + text(entry.what) + ". " + text(entry.why, 400)), ""].join("\n");
}

module.exports = { renderReport, VERDICT };
