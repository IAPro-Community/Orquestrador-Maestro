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
| Vazamento de contexto | Texto da tarefa ausente das sessões, logs e demais bancos do OMP; mensagem `maestro-run` com `excludeFromContext`. **Correção:** o comando digitado fica no `history.db` (histórico local do composer, recurso de ↑/busca), que não é contexto de modelo |

## Achados

1. **Bun mínimo.** OMP 19.8.2 exige Bun ≥ 1.4.4; o Bun global do ambiente (1.3.9) não executa o pacote. O launcher precisa detectar e reportar isso.
2. **Assistente de primeira execução.** Sem `PI_CODING_AGENT_DIR` configurado, o OMP abre um assistente de login de 6 passos. Para o modo Maestro (que não usa modelo do host) isso é atrito; o launcher deve pré-semear a configuração do host.
3. **Binário global diferente.** O `omp` instalado no PATH reporta 18.13.3, não a versão da POC (19.8.2). O launcher deve verificar compatibilidade de versão antes de carregar a extensão.

## Complemento — testes e2e reais (`tests/e2e/omp-tui.e2e.test.js`)

Executados com `MAESTRO_OMP_ISO=<dir> node --test --test-concurrency=1 tests/e2e/omp-tui.e2e.test.js`: OMP real em tmux, provedores shim e um **modelo local falso** (`tests/fixtures/mock-llm/server.js`) que registra cada requisição. Sem a variável, os testes são pulados.

| Caso | Resultado |
| --- | --- |
| Controle: chat nativo chega ao mock | OK |
| `/maestro` completo com modelo do host ativo | **0 inferências do host**; dois Runs `completed`; texto da tarefa fora das sessões do OMP |
| `/maestro-cancel` durante a implementação (cenário `slow`) | executor encerrado, nenhum Run de implementação concluído, branch original intacta, 0 inferências |
| Ctrl+C no OMP durante a implementação | nenhum processo executor órfão |

### Overhead de inferência do OMP nativo (dado para benchmark)

Uma única mensagem `diga oi` no chat nativo, com modelo nunca usado antes, gerou **12 requisições**: 7 sondas de capacidade do modelo, 1 turno principal (12 ferramentas no prompt), 1 `title-request`, 1 `composer-prediction`, 1 título e 1 card de título. Ocioso por 15 s: 0 requisições. No `/maestro` nenhuma dessas ocorre, porque o comando não abre turno do host.

## Limites desta evidência

- Windows e macOS não testados (ambiente Linux).
- Nenhum provedor real, login ou cota foi usado.
