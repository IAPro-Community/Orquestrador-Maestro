# ADR 0070 — Posicionamento meta-harness / control plane

**Status:** aprovado como direção de produto; implementação incremental por host (fase inicial).
**Data:** 2026-12-29
**Origem:** deep interview "Maestro decision validation" e reviews Nexus Claude/Codex/Agy do mesmo dia.

## Contexto

Os primeiros mockups A+B apresentavam o Maestro como superfície de configuração
(modelos, conta, modo) e carregavam uma framing implícito de "abandonar Claude
Code/OMP e usar nosso CLI". O usuário rejeitou esse enquadramento: o valor não
está em configurar, e sim em decidir, coordenar e comprovar — sem que o usuário
precise sair do harness que já usa.

Ao mesmo tempo, a feasibility review (Nexus Claude/Codex/Agy) concluiu
**viável com ressalvas grandes**: orquestração, gates de verificação, ledger de
checkpoint/evidência, injeção de contexto e bloqueio de tool-call só são
enforçáveis onde o host expõe hooks/plugins reais; roteamento dinâmico de
modelo, rotação de conta, budget caps rígidos e `MODEL_LOCK` dentro do TUI de
cada host não são universalmente viáveis e devem permanecer `advisory`/
`unverified` ou viver em dispatch headless/gateway.

## Decisão

1. **O Maestro é meta-harness/control plane, não substituto de harness.**
   "Seu harness executa. O Maestro decide, coordena e comprova."
   - O host continua dono do agent loop, da superfície de chat, do loop de
     execução de tools, da janela de contexto e da sessão.
   - O Maestro é dono da camada de orquestração: decidir se orquestra, rotear
     modelos/harnesses/contas, budget/quota, decompor/delegar, validar/rever,
     checkpoint/recuperar, produzir evidência/auditoria.
   - A superfície primária é **dentro** do host: extensão OMP, hooks/slash
     command do Claude Code, plugin OpenCode, bridge Codex CLI/MCP, ACP onde
     suportado. Cada host recebe a integração mais profunda que ele suporta
     honestamente.
   - O CLI é superfície de **controle/instalação/headless/CI/auditoria/
     recuperação**, não um harness concorrente nem um chat TUI novo.
   - CLI interativo standalone é opcional e secundário; adoção não pode exigir
     abandonar o harness atual.

2. **"Harness" se decompõe em três eixos, nunca colapsados:**
   | Eixo | Conteúdo | Exemplos |
   | --- | --- | --- |
   | Host/superfície | onde o agente executa e o usuário interage | OMP TUI, Claude Code, OpenCode, Codex CLI/desktop, Gemini CLI, IDEs |
   | Runtime provider | como o dispatch acontece | `claude -p` headless, `codex exec`, `opencode run`, adapters `runtime/providers/*` |
   | Model provider | qual modelo atende | Haiku via `claude:<perfil>`, roteadores (LiteLLM/OpenRouter/CCR) atrás da fronteira Maestro |
   ACP e MCP são **protocolos/superfícies planejadas**, não harnesses
   verificados; só entram como equivalentes de host após verificação própria.

3. **Integração por superfícies do host:** extensions, hooks, MCP, ACP,
   headless. O CLI cobre control/headless/CI/audit/recovery.

4. **Níveis honestos (registry atual: 0 governed, 0 goal-integrated):**
   - *Portable* — protocolo/skills instruem o host a preparar contexto e
     verificar contra critérios do projeto.
   - *Governed* — hook/plugin real e confiável aplica política determinística
     (budget de contexto, bloqueio de violação, impedir "done" sem verificação).
   - *Goal-integrated* — ciclo de vida real observado, dono único de
     continuação, aceite independente ligado à revisão exata.
   Nenhuma promoção sem evidência por `HARNESS_HOMOLOGATION_CHECKLIST.md`;
   `harness capabilities` permanece descritivo
   (`claimPolicy: "descriptive-only"`, `promotionAllowed: false`).

5. **Plano incremental por host** (não implementar todos agora):
   - OMP extension primeiro (integração mais profunda existente);
   - depois Claude Code `PreToolUse` **ou** OpenCode V2 plugin;
   - gate de `Governed`: bloquear tool disallowed e "done" sem verificação
     registrada, com entradas no audit ledger;
   - checkpoint durável amarrado a git HEAD/worktree; handoff cross-harness via
     MCP; detecção de checkpoint obsoleto;
   - dispatch headless com worktree + model lock/budget real **somente onde
     provável** (`claude -p`/`codex exec`/`opencode run`).
   O PoC isolado de Claude Code (`runtime/integrations/harness/claude-code-poc.js`)
   prova apenas argv/capability read-only: falha fechada
   (`CLAUDE_POC_ISOLATION_UNSUPPORTED`), sem retry permissivo, sem model lock
   (`MODEL_LOCK_DISPATCH_UNSUPPORTED` preservado nos quatro pontos de emissão
   existentes), budget guard (10 calls default, cap US$ 5, soft stop antes de
   ultrapassar US$ 4, custo `null`/`unavailable` nunca convertido a zero).
   Evidência de shim não homologa host.

6. **Reuso explícito (não duplicar):** `runtime/providers/*`,
   `runtime/interaction/activity.js`, `runtime/runs/`,
   `runtime/accounts/nexus.js`, `runtime/planner/routing-strategy.js` e o CLI
   `harness`. Nenhuma implementação paralela de runtime/event/session.

## Racional de não-duplicação

Componentes externos onde são mais fortes, atrás da fronteira Maestro, como
referência de benchmark ou componente trocável — nunca como prova de
homologação nem com seu modelo de claims (métricas vendor-reported não são
evidência):

| Necessidade | Prior art | Papel no Maestro |
| --- | --- | --- |
| Orquestração multi-agente | oh-my-claudecode/claude-flow/Roo/Boomerang, subagents nativos | baseline de benchmark A/B/C/D; não copiar claim model |
| Roteamento/budget de modelos | Claude Code Router, LiteLLM, OpenRouter | componente de routing/budget rígido atrás da fronteira |
| Workflows duráveis | LangGraph, Conductor OSS | referência; só adotar se sairmos do modelo in-host |
| Workspaces paralelos | Conductor, Claude Squad, worktrees | referência de supervisão, não dependência core |
| Protocolos | MCP gateways, ACP | MCP para estado/tools (plan/checkpoint/verify/status/audit); ACP para editor↔agent/dispatch externo |

Não construir: TUI/chat/agent loop novo, proxy proprietário
Anthropic↔OpenAI, framework tipo LangGraph, política duplicada em scripts por
host, claims universais de resume/Goal.

## Alternativas consideradas

- **Substituir o harness pelo CLI Maestro** — rejeitada: perde o host que o
  usuário já domina, exige migração, compete com prior art consolidado.
- **TUI/chat próprio como superfície principal** — rejeitada: duplica o loop do
  host; valor do Maestro é decisão/evidência, não execução.
- **Afirmar Governed/Goal em todos os hosts de uma vez** — rejeitada: hooks
  fail-open, subagents/slash commands podem contornar; sem enforcement provado
  por host/versão, os claims seriam falsos.
- **Empurrar todo controle de modelo/conta para dentro do TUI do host** —
  rejeitada pela feasibility review: pertence a dispatch headless/gateway;
  in-host fica `advisory`/`unverified` e fail-closed.

## Consequências

- UI/IA lideram com valor de missão: `Nova missão`, `Continuar de onde parei`,
  `Resultado pendente`, `Tarefas anteriores`, `Integração`; configuração é
  secundária; estratégia e evidência antes de gastar quota; tela de resultado
  (diff, testes, revisão, risco residual, custo, aplicar/rollback, continuar no
  harness) é o centro do valor.
- Status de integração exibido honestamente (`Portable`/`Governed`/
  `Goal integrated`); registry atual 0 governed / 0 goal-integrated; superioridade
  só se alegada após benchmark A/B/C/D pareado vs. harness direto.
- Cada host/versão precisa provar enforcement; `unknown` é o estado padrão.
- MCP cobre estado/tools compartilhados, mas nunca é dono do loop nem da sessão.

## Reversibilidade

A decisão é arquitetural, não de código: nenhum host fica acoplado ao Maestro
(hooks/plugins são opt-in com rollback documentado em
`UNIVERSAL_HARNESS_COEXISTENCE.md`). O PoC Claude Code é módulo isolado, sem
toque em `runtime/providers/claude-adapter.js` ou `model-lock.js`; removê-lo
não altera o caminho de produção. Níveis de capability podem ser rebaixados a
qualquer momento quando evidência expira.

## Non-goals

- Não substituir Claude Code/OMP/OpenCode/Codex nem criar loop/chat novo.
- Não certificar Goal lifecycle por deteção de binário, doctor, shim, ACK do
  host ou MCP.
- Não duplicar runtime/event/session nem política por host em scripts.
- Não publicar claims públicos de capability sem evidência
  (`publicClaimAllowed` respeitado; 1.5.0 continua candidato local não publicado).

## Riscos

- Hooks podem ser contornados por slash commands/subagents/caminhos alternativos
  de tool: cada host/versão exige prova de enforcement.
- Custos de dispatch real: só Claude Haiku via `claude:<perfil>` autorizado, cap
  US$ 5, ledger de custo fora do repo; `unavailable` nunca vira zero.
- Contagem divergente entre documentos: este ADR não replica números; a
  matriz canônica é `UNIVERSAL_HARNESS_COEXISTENCE.md`.
- Baselines históricos de `OMP_CLI_GO_NO_GO.md` precisam re-medição na árvore
  atual antes de qualquer comparação.

## Referências

- Matriz canônica de capabilities: `docs/architecture/UNIVERSAL_HARNESS_COEXISTENCE.md`
- Checklist de homologação: `docs/architecture/HARNESS_HOMOLOGATION_CHECKLIST.md`
- Schema de capability: `runtime/integrations/harness/capabilities.js`
- PoC read-only isolado: `runtime/integrations/harness/claude-code-poc.js`
- Política de benchmark pareado: `docs/benchmark.md`
- Especificação da decisão: registro de validação de decisão do produto (memória operacional local).
