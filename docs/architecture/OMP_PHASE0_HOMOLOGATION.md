# Fase 0 — homologação do MVP OMP (2026-12-18)

Branch `feat/omp-cli`, base `10314ae`. Ambiente: Linux, Node 22.17, tmux como terminal real.

## Resultado

| Item | Resultado |
| --- | --- |
| 31 testes offline (`tests/omp-maestro-extension.test.js`, `tests/cli-interactive-session.test.js`) | 31/31 aprovados |
| OMP real isolado | `@oh-my-pi/pi-coding-agent@19.8.2` + `bun@1.4.5` via `scripts/omp-isolated-install.sh`; instalação global não alterada |
| Carregamento da extensão (`-e cli/extensions/omp/maestro.mjs`, `--no-extensions`) | OK na TUI real |
| `/maestro` com provedores simulados (agy/OpenCode shims) | Diálogo de planejamento, status, widget de worktree, diálogo do plano, execução e resultado exibidos; `[modelo confirmado]` nos dois Runs |
| Negação do plano (Esc) | `PLAN_NOT_APPROVED`, nenhuma implementação executada |
| Branch original | `form.js` do projeto intacto; alteração só na worktree isolada |
| Vazamento de contexto | Texto da tarefa não encontrado em sessões, logs ou banco do OMP; mensagem `maestro-run` com `excludeFromContext` |

## Achados

1. **Bun mínimo.** OMP 19.8.2 exige Bun ≥ 1.4.4; o Bun global do ambiente (1.3.9) não executa o pacote. O launcher precisa detectar e reportar isso.
2. **Assistente de primeira execução.** Sem `PI_CODING_AGENT_DIR` configurado, o OMP abre um assistente de login de 6 passos. Para o modo Maestro (que não usa modelo do host) isso é atrito; o launcher deve pré-semear a configuração do host.
3. **Binário global diferente.** O `omp` instalado no PATH reporta 18.13.3, não a versão da POC (19.8.2). O launcher deve verificar compatibilidade de versão antes de carregar a extensão.

## Limites desta evidência

- A sessão OMP não tinha modelo configurado (`no-model`): a ausência de inferência do host está demonstrada pela ausência de modelo e pela leitura do código da extensão (nenhuma chamada de prompt/startAgent), não por telemetria de rede com modelo ativo.
- Cancelamento em execução (`/maestro-cancel` durante o OpenCode) não foi exercitado na TUI real, apenas nos testes offline.
- Windows e macOS não testados (ambiente Linux).
- Nenhum provedor real, login ou cota foi usado.
