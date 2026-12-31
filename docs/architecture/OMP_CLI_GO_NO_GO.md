# Relatório GO / NO-GO — Maestro CLI com OMP

**Data:** 2026-12-18, revisado em 2026-12-22 (uso em forma de conversa) · **Branch:** `feat/omp-cli` · **Plataforma homologada:** Linux · **OMP:** 19.8.2 (Bun 1.4.5)

> **Revisão de 2026-12-23:** o modo Build foi removido (o caminho direto com `@arquivo` o cobre) e Goal deixou de ser
> um modo selecionável: é o laço limitado de *Tentar corrigir*. As evidências abaixo são anteriores a essa revisão.
>
> **Nota de release (2026-12-30):** este relatório é histórico (2026-12-18/22). O candidato local 1.5.0 em
> `fix/release-review-blockers` consolida as correções posteriores; publicação continua pendente, sem push, tag ou
> npm publish. Limites vigentes do candidato estão no `CHANGELOG.md`.

## Veredito

| Escopo | Veredito |
| --- | --- |
| Uso em **Linux** com Claude Code, Codex e Nexus (opcional), perfis por papel, modos Plan/Build/Maestro/Goal, Agent Hub, launcher e doctor | **GO** — com as limitações abaixo |
| agy (planejador) e OpenCode/Flatt (executor) em sessões reais | **GO (experimental)**: o par agy → OpenCode `flatt/deepseek-v4.1-flash` fechou de ponta a ponta em 2026-12-21 (127 s, modelos confirmados nos dois papéis, testes `passed`), depois de corrigido o travamento do OpenCode 2.x (disputa de porta com o serviço do usuário e servidores `--stdio` órfãos). Ainda com poucas execuções reais e latência de upstream alta (até 157 s por turno). Ver `OMP_REAL_HOMOLOGATION.md` |
| Windows e macOS | **NO-GO**: não validados (sem máquina) |
| Publicação | **PENDENTE**: candidato local 1.5.0 consolidado em commits locais; sem push, tag ou npm publish por instrução do responsável (ver "Código e commits") |
| "Economia de tokens" como promessa geral | **NO-GO**: comprovada só para tarefa simples com arquivo citado (estratégia direta); para tarefas padrão o Maestro custa mais que o harness nativo |

## Critérios de aceitação da missão

| Critério | Estado | Evidência |
| --- | --- | --- |
| CLI real abre | ✅ | `maestro-cli` abre o OMP 19.8.2 real (tmux) em teste automatizado e no teste real com Haiku: `scripts/homologate-real-tui.js` |
| Interface interativa funcional | ✅ Linux | e2e em TUI real: dois pedidos seguidos, diff, aplicar, desfazer, pergunta, ajuste, arquivo novo, correção após falha, troca de conta, Esc, Hub |
| Agent Hub acompanha execuções externas | ✅ com limitações explícitas | `OMP_AGENT_HUB.md`; `/jobs` lista `maestro-plan/implement/review` com harness, modelo, conta e sessão; status final aparece como `cancelled`; tokens só no texto de atividade |
| Seleção de harnesses e modelos | ✅ | perfil v2 + menu `/maestro` (Modelos, Conta, Personalizar); catálogo "descoberto" vs "configurado" |
| Maestro é a autoridade no Maestro Mode | ✅ | OMP só renderiza; toda execução passa por `executeTaskSession` → RunStore; modos nativos do OMP bloqueiam `/maestro` |
| Sem inferência duplicada | ✅ medido | 0 requisições ao modelo do host em todos os e2e do Maestro Mode (modelo falso que conta requisições); `close()` do agente do Hub evita +1 turno medido com o padrão |
| Planejamento, implementação e validação | ✅ | real: Haiku/Haiku, Luna→Haiku, Haiku→Luna; verificação determinística |
| Cancelamento e recuperação | ✅ Linux | Esc (ou `/maestro-cancel`) encerra o executor; Ctrl+C no OMP não deixa órfão; cancelamento derruba Nexus e harness neto; worktree isolada preserva o checkout |
| Goal Loop integrado com segurança | ✅ | reutiliza `assessGoalCorrection`; autorização única e limitada (3 tentativas, 6 chamadas); limites de iteração, falha repetida, duração e chamadas |
| Compatibilidade com comandos anteriores | ✅ | `orquestrador-maestro` inalterado; os testes da sessão clássica continuam passando sem alteração de contrato; os da extensão foram reescritos porque a interface mudou de propósito; `bin` ganhou só `maestro-cli` |
| Documentação | ✅ | `docs/maestro-cli/*`, `docs/architecture/OMP_*.md` |
| Testes automatizados | ver "Resultados dos testes" | |
| Homologação real registrada | ✅ parcial | `OMP_REAL_HOMOLOGATION.md`, `OMP_BENCHMARK.md` |
| Tudo publicado em `feat/omp-cli` | ❌ **não** | relatório histórico: só `aae4e6f` e `c136944` foram enviados na época; o candidato local 1.5.0 permanece não publicado |

## Funcionalidades implementadas

* **Launcher** `maestro-cli`, `doctor`, `install`, `update`, `uninstall` (instalação isolada com marca; recusa diretórios alheios; fallback para a sessão clássica).
* **Modos** native, maestro (estratégia por Complexity Gate), plan, build, goal.
* **Perfil v2** (planejador, implementador, revisor opcional com política `never|auto|always`, limites, orçamento) e exemplos.
* **Model lock** novo para Claude (stream) e Codex (registro de sessão do próprio run, via `nexus inspect`); sessões com Claude e Codex.
* **Contas via Nexus** por papel (`provider:perfil`, `:balance`), sem leitura de credenciais; bloqueio em vez de troca automática.
* **Revisor** executável (somente leitura; diff não pode mudar), **uso de tokens real** por estágio, tarefas anteriores no menu.
* **Segurança como teste** (`tests/security-contract.test.js`).

## Reaproveitado do OMP × próprio do Maestro

* **OMP:** TUI, composer e `@arquivo`, histórico e retomada de sessões, diffs/Markdown, teclado, diálogos, Agent Hub, cancelamento de jobs, API de extensões.
* **Maestro:** estratégia, perfis, worktrees, model lock, escopo, verificação, RunStore, Goal, contas, limites, governança, medição de tokens.
* **Não usado do OMP (de propósito):** modelo do host, Vibe, Task Executor, `modelRoles`, SDK embarcado. `OMP com agentes nativos` não foi benchmarkado.

## Resultados dos testes

| Suíte | Resultado |
| --- | --- |
| **2026-12-22, uso em forma de conversa:** suíte completa em 5 partes paralelas, cópia do working tree, Linux | 1818 testes: **1813 passam, 0 falham, 5 pulados** |
| **2026-12-22:** TUI real (11 casos, `tests/e2e`) | 11/11 no código final |
| **2026-12-22:** conversa real com Claude Haiku (4 passos, incluindo falha e correção) | aprovada; ver `OMP_REAL_HOMOLOGATION.md` |
| `npm test` completo, reexecutado do zero após a correção do harness (snapshot do working tree, Linux, Node 22) | 1809 testes (última execução, 2026-12-21, após as correções de porta/órfãos do OpenCode): **1796 passam, 0 falham, 13 pulados** — os 8 pulados a mais são o e2e de TUI real, que exige `MAESTRO_OMP_ISO` e foi executado à parte logo em seguida (8/8). A execução anterior tinha 1 falha, um defeito do harness de e2e (digitava antes de o composer do OMP aceitar teclas), já corrigido |
| e2e de TUI real (`tests/e2e/omp-tui.e2e.test.js`, 8 casos), após a correção | 8/8, duas execuções consecutivas |
| Os 31 testes originais da missão (`omp-maestro-extension`, `cli-interactive-session`) | continuam passando (a suíte da extensão cresceu para 12 casos + 7 de comandos) |
| Novos: contas Nexus, model lock Claude/Codex, perfil v2, modos, revisor, catálogo/CLI, launcher, segurança | todos passando |
| `scripts/validate-public.ps1` | passou |
| Homologação **real** (cota real, modelos baratos): sessão Haiku/Haiku (`claude:<perfil-A>`/`<perfil-B>`), Luna→Haiku, Haiku→Luna (`codex:balance`), TUI via launcher com Haiku, benchmark 3×3 | todas concluídas; detalhes em `OMP_REAL_HOMOLOGATION.md` e `OMP_BENCHMARK.md` |

Os 5 pulados: 3 são específicos de Windows (wrappers PowerShell e dois guardas de execução de scripts), 1 é a certificação de providers reais já existente (opt-in via `MAESTRO_REAL_PROVIDER_E2E=1`, não executada) e 1 é o teste do CLI `go --auto` marcado como gated. Nenhum é desta entrega.

## Benchmark

Ver `OMP_BENCHMARK.md`. Resumo (mediana de 3, Haiku real): tarefa simples com `@arquivo` — gate direto −32 % de custo estimado, −25 % de duração, −65 % de tokens de saída vs harness nativo; plano + implementação sempre: +44 % de custo e ~1,8× de duração; tarefa padrão: +60 % de custo vs nativo. Uma de três execuções do planejador falhou (`PLAN_INVALID`).

## Limitações restantes

1. Linux apenas; Windows/macOS não testados.
2. OMP 19.8.x e Bun ≥ 1.4.4 (o OMP global do ambiente era 18.13.3 e o Bun global 1.3.9: por isso `maestro-cli install`).
3. Hub: agente aparece como `cancelled` ao fim; sem tokens como transcrição; sem progresso percentual.
4. OpenCode: 3 execuções reais concluídas (uma estourou 300 s emitindo eventos, por latência do Flatt); o limite de 300 s do perfil pode ser curto para tarefas de 5–6 turnos. O travamento sem eventos foi corrigido (`--standalone` no executor 2.x; descendentes que escapam do grupo por `setsid` são encerrados no Linux). agy: homologado como planejador dentro do par; 1 execução. A listagem de modelos do OpenCode (`opencode models`) falha quando o serviço de fundo do usuário ocupa a porta; o catálogo cai para IDs configurados.
5. Codex fora do Nexus lê o registro de sessão em `$CODEX_HOME`/`~/.codex`; sem registro legível, bloqueia.
6. Escopo por arquivo do Codex é verificado depois (diff); o do Claude é limitado antes.
7. O estado de quota do Nexus oscila (`UNKNOWN_QUOTA`); o Maestro recusa nesses momentos (correto, mas pode exigir nova tentativa).
8. Sem retentativa automática de plano inválido; a correção após falha reaproveita a edição e o final da saída dos testes (2.000 caracteres).
9. Benchmark: n = 3, uma tarefa por classe, só Claude Haiku; "OMP com agentes nativos" não medido.
10. Revisor só homologado com shims; não exercitado com harness real.
11. Defeitos achados só na homologação real do OpenCode e corrigidos (versão `v2.4.6`, formato do export 2.x): reforçam que o OpenCode precisa de mais execuções reais antes de ser chamado de estável.

## Como baixar, instalar e usar

```bash
git clone https://github.com/IAPro-Community/Orquestrador-Maestro && cd Orquestrador-Maestro
git checkout feat/omp-cli          # histórico: as mudanças daquela entrega estavam no working tree local do autor
npm install
node bin/maestro-cli.js doctor         # diagnóstico
node bin/maestro-cli.js install        # OMP 19.8.2 + Bun 1.4.5 isolados (opcional)
cd /caminho/do/seu/projeto-git && node /caminho/Orquestrador-Maestro/bin/maestro-cli.js
# na TUI: escreva o pedido e tecle Enter; /maestro abre o menu
```

Com a publicação do pacote, `npm i -g @iapro/orquestrador-maestro-cli` passa a expor `maestro-cli` e `orquestrador-maestro`. Guia completo: `docs/maestro-cli/README.md`.

## Código e commits

* Publicados em `origin/feat/omp-cli`: `aae4e6f` (Fase 0), `c136944` (e2e com modelo falso e plano de validação).
* **Histórico (working tree de `feat/omp-cli` na época):** Agent Hub, contas Nexus, `MAESTRO_HOME`, model lock Claude/Codex, perfil v2, modos, revisor, launcher/doctor, extensão e catálogo, benchmark, scripts de homologação real, documentação. O candidato local 1.5.0 atual está consolidado em commits locais; nenhum push, merge em main, tag ou release foi feito.
