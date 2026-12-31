"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const test = require("node:test");
const { IntentRouter } = require("../runtime/planner/intent-router");
const { SkillRouterV3 } = require("../runtime/planner/skill-router-v3");
const canonical = require("../orquestrador/SKILLS_MANIFEST.json").skills;
const catalog = require("../skill-library/PUBLIC_SKILLS_MANIFEST.json").skills;

// Independent prompts, not generated from the triggers under test.
const scenarios = [
  ["payments", "Integrar AbacatePay no checkout", "abacatepay-integration"],
  ["architecture", "Registre a decisão arquitetural da fila", "adr"],
  ["observability", "Quero observabilidade de agente em produção", "agent-observability"],
  ["ai", "Definir fallback do LLM router", "ai-orchestration"],
  ["orchestration", "Dividir a entrega entre multiagentes no AionUI", "aionui-cowork-orchestration"],
  ["automation", "Use um agente de navegador para preencher o formulário", "browser-agent"],
  ["database", "Planejar a migração de banco sem parada", "database-migrations"],
  ["documentation", "Escreva uma wiki técnica para o time", "deep-wiki"],
  ["maintenance", "Atualizar dependencias do pacote", "dependency-upgrade"],
  ["frontend", "Revisar os componentes com design engineering craft", "design-engineering-craft"],
  ["verification", "Confira as fontes da resposta", "doublecheck"],
  ["engineering", "Revise a qualidade de engenharia deste módulo", "engineering-quality"],
  ["communication", "Conectar o webhook WhatsApp da Evolution API", "evolution-api"],
  ["integrations", "Sincronizar o Google Drive da equipe", "google-workspace-sync"],
  ["operations", "Coordenar a resposta a incidente do serviço", "incident-response"],
  ["compliance", "Revisar consentimento para a LGPD Brasil", "lgpd-brasil"],
  ["media", "Ajustar o processamento ao vivo da transmissão", "live-processing"],
  ["review", "Pedir open code review do patch", "open-code-review"],
  ["workflow", "Rodar preflight antes de editar", "preflight"],
  ["governance", "Auditar plugin antes de instalar", "quality-gate"],
  ["delivery", "Preparar release com rollback", "release-engineering"],
  ["research", "Pesquisar e sintetizar alternativas de hospedagem", "research-and-synthesis"],
  ["saas", "Crie um painel administrativo para as assinaturas", "saas-admin-dashboard"],
  ["security", "Mapear fronteiras de confiança do serviço", "threat-modeling"],
  ["analytics", "Adicionar event tracking ao cadastro", "unified-analytics"],
  ["quality", "Validar antes de concluir a entrega", "verification-before-completion"],
  ["testing", "Criar teste e2e da troca de senha", "webapp-testing"],
  ["marketing", "Analisar leads qualificados WhatsApp", "whatsapp-meta-ads-leads"]
];

function router(t) {
  const userHome = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-category-"));
  t.after(() => fs.rmSync(userHome, { recursive: true, force: true }));
  return new IntentRouter({ maestroRoot: path.resolve(__dirname, "../orquestrador"), userHome });
}

test("each canonical category routes a representative task to the intended skill", t => {
  const runtime = router(t);
  const categories = new Set(Object.values(canonical).map(skill => skill.category));
  assert.deepEqual(new Set(scenarios.map(([category]) => category)), categories);
  for (const [category, intent, name] of scenarios) {
    const expected = "skill-" + name;
    assert.equal(canonical[expected]?.category, category);
    assert.equal(runtime.resolve(intent).primarySkill?.id, expected, intent);
  }
});

test("explicit public skill selection takes precedence over unrelated routing evidence", t => {
  const runtime = router(t);
  for (const {id} of catalog) {
    const task = "/skill:" + id + " para preparar release com rollback";
    assert.equal(runtime.resolve(task).primarySkill?.id, id, task);
  }
});

test("Router v3 respects category intent, deprecations and the no-fanout policy", () => {
  const runtime = new SkillRouterV3({ maestroRoot: path.resolve(__dirname, "../orquestrador") });
  for (const [category, intent, name] of scenarios) {
    const expected = "skill-" + name;
    const result = runtime.resolve(intent);
    if (category === "review") {
      assert.equal(canonical[expected].maturity, "deprecated");
      assert.ok(!result.allSkills.some(skill => skill.id === expected));
    } else if (category === "orchestration") {
      assert.ok(result.rejected.some(entry => entry.id === expected && entry.reason === "complexity-no-fanout"));
      assert.ok(!result.allSkills.some(skill => skill.id === expected));
    } else {
      assert.equal(result.primarySkill?.id, expected, intent);
    }
  }
});
