# OMP como host opcional do Maestro — estudo e POC

**Data:** 2026-12-18. **Decisão:** GO para extensão experimental; NO-GO para certificar integração real ou substituir toda a CLI.

## Baseline e evidência

- Maestro: clone local main em ee00b86, com MVP interativo anterior aplicado e não commitado. Nenhum arquivo anterior foi alterado nesta POC. A linha v1 não foi modificada.
- OMP: árvore da main `d934ed035eb7417ee0f0e8ecd5a15439437a6f6d`, package de coding-agent 19.8.2, MIT.
- Slim: árvore da master `a0f78dd6455b9222103bba4ea338837913f94830`, MIT.
- Código upstream consultado via GitHub, não compilado nem executado localmente. Não há cópia de implementação upstream neste patch. Para trabalho posterior, fixar versão compatível e manter os avisos de licença de código eventualmente incorporado.

## Auditoria de superfícies

| Superfície | Evidência no upstream | Implicação |
| --- | --- | --- |
| Vibe | `src/vibe/runtime.ts`: VIBE_CLI_AGENT mapeia fast→sonic e good→task; usa runSubprocess/runSubagentFollowUpTurn e AgentRegistry | Os workers têm identidade/JSONL/lifecycle próprios. Não são automaticamente CLIs externas. Não ativar Vibe junto ao Maestro. |
| task | `src/task/executor.ts`: createAgentSession na criação e restauração; resolução de modelo, isolamento e lifecycle próprios | Não reutilizar executor/scheduler para uma execução já admitida no Maestro. |
| modelRoles | `src/config/model-roles.ts`: aliases @smol, @task, @plan, @advisor etc. | Reutilizáveis nos modos de inferência próprios do OMP, não são seleção de harness. Maestro precisa de perfil provider/model explícito e model lock; evitar fallback silencioso. |
| Agent Hub | `src/modes/agent-hub-runtime.ts`: leitura do registro e artefatos de agentes; `docs/agent-hub.md`: inspeção, custo, acompanhamento e cancelamento | A UI pode ser usada sem fork quando o agente externo é registrado com startAgent. Não inventar uso nem converter ID de run em ID de agente. |
| Extensões | `src/extensibility/extensions/types.ts` e `runner.ts`: registerCommand, input, setStatus/setWidget, sendMessage, sessionModes, startAgent, before_subagent_spawn | Comando determinístico permite invocar Maestro sem turno OMP. before_subagent_spawn altera modelo/bloqueia, mas não é interface de substituição de execução. |
| startAgent | `src/extensibility/extensions/agent-run.ts`: cria job task externo, callbacks signal/append/setActivity, transcript e fechamento; `test/extension-agents.test.ts` testa entrega e parking | É a extensão alvo para integração plena do Agent Hub, mas resultados normais são entregues ao agente pai e podem induzir novo turno. Validar supressão de auto-inferência e persistência antes de escolher como padrão. |
| SDK | `src/sdk.ts` e `docs/sdk.md`: createAgentSession, descoberta de modelos, autenticação, contexto/extensões e sessão | Embedding completo traz outro motor de agente. Não usar como gateway de Antigravity; começar com processo OMP instalado e extensão explícita. |
| Slim ACP | `src/tools/acp-run.ts`: spawn por invocação, initialize, session/new, seleção opcional de modelo, session/prompt, notificações, permissões. `docs/acp-agents.md`: wrapperModel separado de modelo externo | Bom padrão de protocolo, mas wrapper requer inferência (além do diretor e do agente externo). Não ideal como caminho econômico padrão. |

Fontes fixadas:
- [Vibe runtime](https://github.com/can1357/oh-my-pi/blob/d934ed035eb7417ee0f0e8ecd5a15439437a6f6d/packages/coding-agent/src/vibe/runtime.ts)
- [Vibe docs](https://github.com/can1357/oh-my-pi/blob/d934ed035eb7417ee0f0e8ecd5a15439437a6f6d/docs/vibe-mode.md)
- [task executor](https://github.com/can1357/oh-my-pi/blob/d934ed035eb7417ee0f0e8ecd5a15439437a6f6d/packages/coding-agent/src/task/executor.ts)
- [modelRoles](https://github.com/can1357/oh-my-pi/blob/d934ed035eb7417ee0f0e8ecd5a15439437a6f6d/packages/coding-agent/src/config/model-roles.ts)
- [Agent Hub](https://github.com/can1357/oh-my-pi/blob/d934ed035eb7417ee0f0e8ecd5a15439437a6f6d/docs/agent-hub.md)
- [API de extensão](https://github.com/can1357/oh-my-pi/blob/d934ed035eb7417ee0f0e8ecd5a15439437a6f6d/packages/coding-agent/src/extensibility/extensions/types.ts)
- [Extensão de agente externo](https://github.com/can1357/oh-my-pi/blob/d934ed035eb7417ee0f0e8ecd5a15439437a6f6d/packages/coding-agent/src/extensibility/extensions/agent-run.ts)
- [Extension docs](https://github.com/can1357/oh-my-pi/blob/d934ed035eb7417ee0f0e8ecd5a15439437a6f6d/docs/extensions.md)
- [Loading](https://github.com/can1357/oh-my-pi/blob/d934ed035eb7417ee0f0e8ecd5a15439437a6f6d/docs/extension-loading.md)
- [SDK](https://github.com/can1357/oh-my-pi/blob/d934ed035eb7417ee0f0e8ecd5a15439437a6f6d/docs/sdk.md)
- [Slim ACP](https://github.com/alvinunreal/oh-my-opencode-slim/blob/a0f78dd6455b9222103bba4ea338837913f94830/src/tools/acp-run.ts)
- [Slim ACP docs](https://github.com/alvinunreal/oh-my-opencode-slim/blob/a0f78dd6455b9222103bba4ea338837913f94830/docs/acp-agents.md)

## Autoridade e arquitetura

```text
OMP opcional (TUI, ações, widgets, chat nativo separado)
    /maestro → extensão explícita
                  │ stdio local, um processo por tarefa
                  ▼
Maestro executeTaskSession (MVP anterior, sem alterações)
    │ createRuntimeApplication → createRun / executePreparedRun
    ├─ WorkspaceManager: worktree isolada de HEAD
    ├─ agy: planejamento + model lock
    ├─ aprovação humana real do artefato
    ├─ OpenCode: implementação de escopo restrito + model lock
    ├─ verificação predefinida local
    └─ RunStore / diff / resultado
```

Não usar inferência do OMP para traduzir a tarefa a outra ferramenta. Não chamar sendUserMessage, prompt, startAgent, tool ou SDK durante o fluxo explícito. OMP recebe somente estado, IDs e resultados display-only fora do contexto; o plano é mostrado apenas na confirmação. Nenhuma conta ou credencial passa pelo bridge. O código Node worker reutiliza o caso de uso existente, não constrói outra fila ou registro.

O bridge JSON-RPC existente em runtime/bridge tem contratos de admissão durável, runs.submit, consulta e cancelamento, mas o MVP interativo ainda executa dois Runs diretamente e não habilita model lock na admissão durável não homologada. Por isso o transporte de stdio desta POC é privado e descartável. Para produto, evoluir a fachada existente, não criar outro daemon/bridge permanente.

### Duas experiências distintas

1. **Maestro controlando o fluxo:** nenhum modelo pai do host; perfil Maestro define planejador e executor. Primeira POC usa /maestro. Próximo passo: modo Maestro com composer interceptado e status/diff mais ricos.
2. **OMP controlando o fluxo:** modelo diretor OMP nativo pode invocar uma única execução delegada ao Maestro; uma extensão pode registrar o agente remoto com startAgent. Não chamar o fluxo completo de planejamento do Maestro nesse caso — seria orquestração duplicada. Usar execução única, com autorização e política Maestro; testar a entrega de resultados e eventual inferência de revisão explicitamente.

Não substituir task/vibe_spawn globalmente, nem engrenar dois Goal Loops. OMP serve como host opcional, preservando a CLI standalone e integração futura com outros hosts.

## Como reproduzir

Pré-requisito: aplicar o patch MVP anterior à mesma baseline antes deste patch. Node >=20.19, Git; nenhuma instalação ou provedor real necessário para os testes.

```bash
node --test tests/omp-maestro-extension.test.js
node --test tests/cli-interactive-session.test.js
npm run validate
```

A suíte OMP usa contrato simulado de UI/commands e subprocesso Node real, com shims agy e OpenCode do MVP; os testes do cadastro e as alterações Git são reais. Conta as duas invocações de inferência simuladas; chamadas de detecção não contam. Cobre aprovação negada, erro de verificação, model lock, concorrência, cancelamento na aprovação e não ativação de turno do host.

### Teste manual posterior, mediante aprovação de uso real

Assumindo OMP compatível já instalado, da raiz do projeto alvo:

```bash
omp --no-extensions -e /caminho/maestro/cli/extensions/omp/maestro.mjs
```

Digite `/maestro Corrigir a validação do cadastro`. Aprove as duas etapas somente se quiser usar as cotas. A extensão mostra worktree, estágios, IDs e resultado, permitindo auditar a worktree e o RunStore. A confirmação não altera branch original. `/maestro-cancel` é pedido de cancelamento cooperativo; o comportamento de teclado da TUI durante diálogos deve ser homologado. Saída forçada do processo/OS não é garantia de término de processo filho. Para testar sem gasto, rode a suíte offline, ou monte ambiente isolado com os shims antes de abrir OMP.

A extensão recusa contexto subagente, modos ativos/pausados, atividade nativa e inputs simultâneos. Solicita interromper cache warming durante execução. Use somente projetos e instalações confiáveis; OMP não possui uma barreira de confiança do projeto equivalente a sandbox de SO. `--no-extensions` não transforma o projeto em ambiente seguro nem desliga todos os seus recursos nativos.

## Gates da próxima versão

| Passo | Aceite |
| --- | --- |
| OMP real com shims | Carregar arquivo pela opção -e; conferir import.meta.url, diálogo, widget, eventos, cancelamento e ausência de requisição de modelo do host (telemetria/rede controladas). |
| Agente externo no Hub | Usar startAgent para projeção de progresso; comprovar que entrega de job não inicia inferência extra no modo Maestro; cancelar e reconciliar terminalidade com RunStore. Não persistir prompts/diffs sensíveis no OMP. |
| Perfis | Selecionar provider/model por responsabilidade de catálogo Maestro; modelRoles do OMP só para chat nativo; certificar model lock de outros adapters antes de liberá-los. |
| Conversa | Composição contínua, retomada por IDs e eventos persistidos, modo próprio; não reutilizar automaticamente histórico de outro harness. |
| Distribuição | Launcher opt-in, versão fixada, compatibilidade Windows/Linux/macOS, testes de contrato em upgrades do OMP, sem instalação global automática. |
| ACP | Se necessário, expor Maestro como servidor ACP sobre o bridge existente; sem wrapper LLM por padrão. |

### Limitações e veredito

GO para adapter experimental sem fork e sem modificação do MVP. NO-GO para afirmar que a CLI real ou Agent Hub estão completos. Não há binário OMP/Bun/PowerShell neste ambiente; o clone direto upstream falhou por TLS, então a fonte foi lida pelo conector GitHub. A validação do repositório roda apenas o subset JSON quando PowerShell está indisponível. Não houve login, inferência real/paga, extração OAuth, proxy, instalação global, commit, push, merge ou deploy. Não foram alterados Nexus, Calango ou IAPro-SDK.
