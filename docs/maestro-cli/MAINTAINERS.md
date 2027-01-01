# Guia de mantenedores — Maestro CLI / OMP

## Mapa do código

| Peça | Onde |
| --- | --- |
| Launcher, doctor, install/uninstall | `bin/maestro-cli.js`, `cli/launcher/` |
| Extensão OMP: entrada e autorização · execução e progresso · menu · tela de decisão | `cli/extensions/omp/maestro.mjs`, `run-view.mjs`, `menu.mjs`, `screen.mjs` |
| Base da tarefa, aplicar/desfazer, memória curta, atividade | `runtime/interaction/session-base.js`, `apply-result.js`, `conversation.js`, `activity.js` |
| Transporte privado extensão ⇄ runtime | `cli/extensions/omp/worker.cjs` (NDJSON, um processo por tarefa), `catalog.cjs` (seletores) |
| Compatibilidade OMP/Bun | `cli/extensions/omp/compat.json` |
| [Orquestrar](6-orquestrar.md), descoberta e permissões por papel | `cli/commands/orchestrate.js`, `runtime/interaction/orchestrator-discovery.js` |
| [Prontidão para produção](8-prontidao-para-producao.md) ([arquitetura](../architecture/PRODUCTION_READINESS_LOOP.md)) | `cli/commands/readiness.js`, `runtime/production-readiness/` |
| Preferências por conversa e menu compartilhado | `runtime/interaction/orchestration-settings.js`, `cli/orchestration-menu.mjs` |
| [Chat com cliente nativo](7-chat.md), cópia e diagnóstico | `cli/commands/chat.js`, `runtime/interaction/chat-host.js`, `chat-workspace.js`, `project-brief.js` |
| Verificações do projeto na sessão | `runtime/verification/session-command.js`, `engine.js`, `runtime/interaction/session-scope.js` |
| Modos, Goal, estratégia | `runtime/interaction/session-modes.js` |
| Sessão (plano → implementação → revisão) | `runtime/interaction/task-session.js`, `session-scope.js` |
| Pendente, aplicar/descartar, trava por projeto | `runtime/interaction/result-lifecycle.js` |
| Perfis, modelos | `runtime/interaction/profiles.js`, `profiles/`, `model-catalog.js` |
| Contas Nexus | `runtime/accounts/nexus.js` |
| Model lock Codex / tokens | `runtime/providers/codex-session-record.js`, `runtime/telemetry/session-usage.js` |

Princípio: a extensão é só interface. Toda execução termina em `executeTaskSession` → `createRun`/`executePreparedRun` (RunStore único). Não crie fila, scheduler, Goal Loop ou registro paralelos.

## Como uma conversa funciona

- **Base:** a extensão usa `base: "project"` (cópia do projeto como está, registrada em um commit só na branch `maestro-session-*`) ou `base: "previous"` (resultado ainda não aplicado). A sessão clássica usa `head`. `origin` é o estado do projeto no início; o diff final é sempre contra ele.
- **Aplicar** compara cada arquivo com `origin` por hash, então mudanças não commitadas são aceitas e edições concorrentes bloqueiam.
- **Estado em `<projeto>/.orquestrador/runtime/`** (ignorado pelo Git local): `pending.json`, `last-apply.json` (contém o patch para desfazer) e `conversation.json` (3 últimos pedidos, enviados só ao planejador).
- **Privacidade no OMP:** pedido, plano e diff não entram na sessão dele. As respostas a perguntas entram, porque são a conversa; ficam fora do contexto do modelo do host.
- **`flexible: true`** liga resposta, arquivos novos, testes sob pedido e passos (`parsePlannerReply`). Sem ele, `parsePlan` continua estrito.
- **Passos:** a falha de testes em um passo intermediário é tolerada; o último precisa passar.

### Orquestrar

`/orquestrar` usa a identidade de sessão fornecida por OMP. Sem ID, a chave é temporária. A CLI usa `--conversation` ou a conversa padrão. Uma chave derivada do caminho do projeto, interface e identificador separa `orchestration/<chave>.json` na raiz do Maestro e `pending-<chave>.json` e `conversation-<chave>.json` no runtime do projeto. Autorizações de execução nunca são gravadas nessa configuração. Os outros modos mantêm os arquivos anteriores. A trava e o registro de desfazer são do projeto. O desfazer usa a chave da aplicação original ao atualizar o histórico.

A CLI e o OMP passam o perfil confirmado para `runMode`. O planejador pode responder, perguntar ou sugerir um plano. Cada pergunta aceita volta ao mesmo ciclo com os esclarecimentos anteriores. O executor recebe os passos aprovados. Uma verificação final com falha, uma execução confirmada sem edições ou uma criação pendente permite solicitar uma correção. O modo exige `create` para novos caminhos. O controle de escopo emite `SESSION_INCOMPLETE` se o passo fizer apenas parte das criações e `SESSION_NO_CHANGES` se nada mudar. A nova tentativa começa sobre `previous` e mantém a origem do diff, os critérios e o saldo de chamadas. Cada tentativa requer novo consentimento.

Para testar a jornada em isolamento, use os comandos abaixo. O teste de terminal requer a instalação isolada e o tmux indicados na seção de testes.

```sh
node --test tests/orchestrator-discovery.test.js tests/cli-orchestrate.test.js tests/omp-orchestration.test.js tests/session-modes.test.js
MAESTRO_OMP_ISO=/tmp/omp node --test --test-name-pattern="Orchestrate in the real TUI" tests/e2e/omp-tui.e2e.test.js
```

### Verificação do modelo (model lock)

Nenhuma execução de sessão vale sem prova de qual modelo rodou. Como cada harness informa isso:

| Harness | Prova usada | Observação |
| --- | --- | --- |
| `claude` | `system/init.model`, `assistant.message.model` e `result.modelUsage` do stream | exige ID completo; inclui tokens reais |
| `agy` | `init.model` do stream | |
| `opencode` | `step_finish` (provider/model) ou, no 2.x, o export sanitizado da sessão (`--standalone`): provider **e** id do modelo do turno do assistente | o provider conta: `flatt/deepseek-v4.1-flash` ≠ `opencode/deepseek-v4.1-flash`; homologado em real 1 vez, ver limitação em OMP_REAL_HOMOLOGATION.md |
| `codex` | o stdout **não** traz o modelo; o Maestro lê só o arquivo `rollout-…-<thread_id>.jsonl` do próprio run, no `CODEX_HOME` informado por `nexus inspect` | sem Nexus usa `$CODEX_HOME` ou `~/.codex`; registro ausente ⇒ bloqueia |


## Testes

```bash
npm test                                    # suíte completa (runner single-thread; leva ~20 min)
node --test tests/session-modes.test.js     # exemplo: um arquivo
scripts/omp-isolated-install.sh /tmp/omp    # OMP/Bun fixados, isolados
MAESTRO_OMP_ISO=/tmp/omp node --test tests/e2e/omp-tui.e2e.test.js   # TUI real, ~40 s (tmux) + modelo falso
```

No CI, o job `Real OMP TUI with simulated providers (Ubuntu)` faz o mesmo e define `MAESTRO_OMP_E2E_REQUIRED=1`: sem tmux ou OMP, ele falha em vez de pular os cenários.

Os e2e abrem o OMP real num diretório de agente descartável, com um servidor OpenAI-compatível local que **conta requisições** (`tests/fixtures/mock-llm`): é assim que se prova "0 inferências do host". Os fixtures fixam `MAESTRO_HOME` num diretório temporário: nenhum teste pode escrever em `~/.orquestrador`.

Homologação com cota real (sempre modelo barato, sempre opt-in):

```bash
MAESTRO_NEXUS_BIN=nexus node scripts/homologate-real-session.js --profile p.json --approve-real-usage
MAESTRO_NEXUS_BIN=nexus node scripts/benchmark-omp-cli.js --account claude:<perfil> --runs 3 --approve-real-usage
```

## Atualizar a versão do OMP

1. `scripts/omp-isolated-install.sh /tmp/omp` com `MAESTRO_OMP_VERSION=<nova>` (e Bun mínimo exigido em `package.json` do OMP).
2. Rodar os e2e. Pontos que costumam quebrar: assinatura de `ctx.startAgent`, eventos de entrega de jobs (`async-result`), `ctx.ui.select/confirm`, `getAsyncJobSnapshot`, primeiro uso (assistente de login).
3. Reexecutar a medição "0 inferências do host" (`tests/e2e`, caso do Hub).
4. Só então ajustar `tested`/`below` em `compat.json`.

## Convenções

* Sem shell em processos filhos; argumentos em array. Sem leitura de credenciais; `tests/security-contract.test.js` falha se aparecer.
* Nada de e-mail/ID de conta em RunStore, logs ou mensagens: só `provider:perfil`.
* Números de tokens/custo vêm do harness ou ficam `null`.
* Mensagens ao usuário em português, códigos de erro estáveis em maiúsculas.
