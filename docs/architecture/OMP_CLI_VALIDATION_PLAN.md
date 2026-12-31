# Plano de validação — Maestro CLI com OMP e contas via Nexus

**Data:** 2026-12-18. **Branch:** `feat/omp-cli`. **Estado:** Fase 0 concluída (ver `OMP_PHASE0_HOMOLOGATION.md`).

Este plano define o que precisa ser entregue, como cada item será provado e o que conta como evidência. Uma funcionalidade só é marcada como pronta com evidência do nível exigido na coluna "Nível".

## 1. Níveis de evidência

| Nível | Significado | Custo |
| --- | --- | --- |
| **O** — offline | `node --test` com shims de provedor e fakes de contrato | zero |
| **T** — TUI real | OMP 19.8.2 isolado (`scripts/omp-isolated-install.sh`) dirigido por tmux, provedores shim | zero |
| **M** — modelo local falso | OMP com provedor OpenAI-compatível em `127.0.0.1` que **conta requisições**; prova inferência do host = 0 | zero |
| **R** — real | harness oficial com conta real, chamada mínima, **somente com aprovação explícita por item** | cota |

Regra: nenhum item que dependa de comportamento de provedor/host fecha só com nível O.

## 2. Infraestrutura de validação (pré-requisito, sem custo)

| ID | Entrega | Aceite |
| --- | --- | --- |
| V0 | Servidor mock OpenAI-compatível (`tests/fixtures/mock-llm/`) que registra cada requisição em JSONL; config `models.yml` do OMP isolado apontando para ele | OMP lista e usa o modelo mock; contagem de requisições confiável |
| V1 | Driver tmux reutilizável (`scripts/omp-tui-drive.sh`): sobe OMP isolado com fixture, envia teclas, captura tela em arquivo | Reproduz a homologação da Fase 0 em um comando |
| V2 | Pré-semeadura do diretório do host para pular o assistente de primeira execução | TUI abre direto no composer |
| V3 | Shim lento/travável (`MAESTRO_SESSION_CASE=slow`) | Permite cancelar durante implementação |
| V4 | Fixture de saída `nexus accounts list --json` **sintética** (sem e-mails/IDs reais) | Usada nos testes de descoberta de contas |

## 3. Matriz de validação por fase

### Fase 0 — MVP (fechar pendências)

| ID | Caso | Nível | Aceite |
| --- | --- | --- | --- |
| F0.1 | 31 testes anteriores | O | ✅ 31/31 |
| F0.2 | `/maestro` fluxo completo, negação de plano | T | ✅ registrado |
| F0.3 | `/maestro-cancel` durante implementação | T (V3) | processo filho encerrado, Run cancelado no RunStore, nenhum arquivo alterado fora da worktree |
| F0.4 | Inferência do host durante `/maestro` com modelo ativo | M (V0) | 0 requisições ao mock |
| F0.5 | Encerramento do OMP (Ctrl+C / `session_shutdown`) no meio do fluxo | T | sem processo órfão (`pgrep`), RunStore consistente |

### Fase 1 — Agent Hub via `ctx.startAgent()`

| ID | Caso | Nível | Aceite |
| --- | --- | --- | --- |
| F1.1 | Planner e executor aparecem como agentes no Hub com harness, modelo solicitado/observado, sessão Maestro, worktree | T | captura do Hub mostra os campos; nada inventado |
| F1.2 | `setActivity` reflete estágio e duração | T | atividade muda plano → implementação → verificação |
| F1.3 | Tokens/custo: `append` só com números reportados pelo harness | O+T | campo ausente quando o harness não reporta |
| F1.4 | **Entrega de resultado não dispara turno do pai** | M | 0 requisições ao mock após conclusão; se houver, documentar mecanismo suportado que suprime (ou manter widget e registrar limitação) |
| F1.5 | Cancelar pelo Hub (`/jobs kill`) → cancela Run Maestro | T | estado terminal igual no Hub e no RunStore |
| F1.6 | Falha/bloqueio (quota, auth, model mismatch) aparece como falha com código | O+T | código Maestro visível, stderr bruto nunca exibido |
| F1.7 | Hub não persiste prompt/diff sensível | T | busca do texto da tarefa nos dados do OMP = 0 |

### Fase 2 — CLI `maestro-cli`

| ID | Caso | Nível | Aceite |
| --- | --- | --- | --- |
| F2.1 | `orquestrador-maestro` e comandos atuais inalterados | O | suíte existente + snapshot de `--help` |
| F2.2 | Novo comando `maestro-cli` (bin adicional) abre OMP com a extensão; sem OMP → mensagem acionável e fallback para sessão CLI existente | T | dois cenários capturados |
| F2.3 | Detecção de versão OMP/Bun incompatível (ex.: Bun 1.3.9, OMP 18.x) | O+T | erro claro, sem stack trace |
| F2.4 | Composer, streaming, histórico, menções `@arquivo`, markdown, diff, teclado | T | reaproveitados do OMP; checklist com captura por item; nenhuma TUI paralela |
| F2.5 | Seletores de harness/modelo/perfil como comandos da extensão | T | troca persiste na sessão e aparece no status |
| F2.6 | Retomada de sessão (`--resume`) recupera estado Maestro pelo ID | T | Runs anteriores listados |

### Fase 3 — Modos

| ID | Caso | Nível | Aceite |
| --- | --- | --- | --- |
| F3.1 | Native: extensão não intercepta nada | M | mock recebe requisições normais; extensão sem efeito |
| F3.2 | Maestro: composer roteado ao Maestro | M | 0 requisições ao mock por tarefa |
| F3.3 | Plan: nenhuma escrita | O+T | `git status` da worktree limpo; executor não chamado |
| F3.4 | Build: só implementador | O | 1 chamada ao executor, 0 ao planner |
| F3.5 | Goal: usa Goal Loop do Maestro, critérios e continuidade | O+T | ciclo para no critério ou no limite; nenhum goal/vibe do OMP ativo |
| F3.6 | Exclusão mútua com modos nativos (plan/vibe/goal/loop do OMP) | T | ativar um bloqueia o outro com mensagem |

### Fase 4 — Harnesses e modelos por papel

| ID | Caso | Nível | Aceite |
| --- | --- | --- | --- |
| F4.1 | Schema de perfil v2: planner/executor/reviewer × harness/modelo/conta + validação, fallback, orçamento, limites | O | perfil v1 Neon→DeepSeek continua válido |
| F4.2 | Descoberta de modelos com IDs reais por harness (comandos oficiais de listagem) | O+R | lista vem do harness; nada hardcoded como disponível |
| F4.3 | Model lock por adapter (agy, opencode, claude, codex) | O+R | adapter sem verificação → bloqueia, não degrada |
| F4.4 | Combinações da missão (§10) | O cada; R as aprovadas | matriz preenchida com resultado real ou "não homologado" |
| F4.5 | Sem substituição silenciosa / fallback pago | O | troca exige confirmação na UI |

### Fase 5 — Economia de tokens

| ID | Caso | Nível | Aceite |
| --- | --- | --- | --- |
| F5.1 | Complexity Gate decide direto vs. planejado | O | casos rotulados → estratégia esperada |
| F5.2 | Implementador recebe só Brief/Capsule, nunca histórico | O | prompt capturado no shim não contém histórico |
| F5.3 | Limites de chamadas/orçamento e anti-loop | O | parada com código ao exceder |
| F5.4 | Benchmark 4 condições (§11 da missão) no `benchmark-harness` | O (estrutura) + R (números) | relatório só com números medidos; sem dados → "não medido" |

### Fase 6 — Segurança e plataformas

| ID | Caso | Nível | Aceite |
| --- | --- | --- | --- |
| F6.1 | Nenhuma leitura de arquivo de credencial pelo Maestro | O | teste que falha se o código abrir caminhos de credenciais conhecidos |
| F6.2 | `safeEnvironment` remove segredos; contas só por perfil delegado (§4) | O | |
| F6.3 | Linux | T+R | este ambiente |
| F6.4 | Windows / macOS | T | **depende de máquina disponível** — sem ela, registrar como não validado |

### Fases 7–8 — UX, distribuição, docs

| ID | Caso | Nível | Aceite |
| --- | --- | --- | --- |
| F7.1 | Feedback em menos de 1 s ao enviar a tarefa e papel ativo sempre visível | T | captura |
| F8.1 | `maestro-cli omp install/update/uninstall` isolado e reversível | T | uninstall remove só o que instalou |
| F8.2 | `maestro-cli doctor` cobre OMP, Bun, harnesses, Nexus, versões | O+T | cada falha com ação sugerida |
| F8.3 | Docs: primeiros passos, perfis exemplo, arquitetura, novo harness, mantenedores | revisão | `scripts/validate-public.ps1` passa |

## 4. Contas de outros perfis via Nexus

### 4.1 Como o Nexus faz (lido do código, não alterado)

- Cada conta é um **perfil** com HOME próprio. Ao lançar um harness, o Nexus define `HOME`, `USERPROFILE`, `XDG_CONFIG_HOME/CACHE/DATA/STATE`, caches de toolchain e `NEXUS_REAL_HOME` (home verdadeiro) — `internal/runtime/profile_env.go`.
- No Linux, quando o harness usa Secret Service (agy), envolve o processo em `dbus-run-session` + `gnome-keyring-daemon` privado, para que o chaveiro do perfil não se misture com o do usuário — `internal/runtime/credentials_linux.go`.
- Interface pública: `nexus <provider>:<perfil> [flags nativas]`, `nexus accounts list --json` (campos `provider_id`, `profile_id`, `authenticated`, `eligibility`, …), `nexus config fallback enable|disable`. Provedores suportados incluem `claude`, `codex`, `agy`, `opencode`, `cursor` e `omp`.

### 4.2 Decisão: o Maestro delega, não injeta

O Maestro **não** replica o isolamento do Nexus. Copiar só o `HOME` sem o chaveiro privado faria o agy usar silenciosamente a conta do chaveiro principal — exatamente a troca de conta não autorizada que a missão proíbe. O Maestro também nunca lê, copia ou renova credenciais.

Dois modos suportados:

| Modo | Como | Uso |
| --- | --- | --- |
| **Herdado** | Nexus lança o host: `nexus omp:<perfil>` ou executa `maestro-cli` dentro do perfil. Todos os harnesses filhos herdam a conta. | Uma conta para tudo; zero configuração no Maestro |
| **Por papel** | No perfil Maestro, cada papel declara `account: { via: "nexus", ref: "claude:<perfil>" }`. O adapter troca o executável por `nexus` e prefixa `<provider>:<perfil>` aos argumentos nativos. | Planner numa conta, executor em outra |

Regras do modo por papel:

1. Referência explícita obrigatória; `:balance` só se o usuário habilitar no perfil, e o perfil observado é registrado no Run.
2. Conta esgotada → falha com código (`ACCOUNT_EXHAUSTED`), nunca troca automática, independentemente da configuração de fallback do Nexus.
3. Registrar no RunStore apenas `provider:perfil`, nunca e-mail ou campo `account`.
4. Seletor de contas na CLI lê `nexus accounts list --json` e mostra `profile_id`, autenticação e elegibilidade.
5. Sem Nexus instalado, a opção não aparece e o Maestro funciona normalmente.

### 4.3 Achado que exige correção

Na Fase 0, o RunStore e as worktrees do Maestro foram gravados sob `$HOME/.orquestrador`. No modo herdado, isso espalharia o estado do Maestro pelo HOME de cada perfil. O Maestro deve resolver seu diretório de estado por `MAESTRO_HOME` → `NEXUS_REAL_HOME` → `HOME`.

### 4.4 Validação das contas

| ID | Caso | Nível | Aceite |
| --- | --- | --- | --- |
| N1 | Detecção do Nexus (presente/ausente/versão) | O | ausente → recurso oculto |
| N2 | Parser de `accounts list --json` com fixture sintética V4 | O | campos sensíveis descartados |
| N3 | Leitura real de `nexus accounts list --json` | R (sem cota) | parse OK; nada sensível em log |
| N4 | `nexus <provider>:<perfil> --version` | R (sem cota) | exit code e stdout limpos, sem banner |
| N5 | Pureza do stdout em modo print/JSON através do Nexus (eventos de model lock intactos) | R (1 chamada mínima por harness) | model lock verificado através do Nexus |
| N6 | Cancelamento: SIGTERM no Maestro encerra `nexus` e o harness neto | O (shim de nexus) + R | sem órfãos |
| N7 | Perfil esgotado / não autenticado → código claro, sem troca | O + R (sem cota, perfil esgotado já existente) | |
| N8 | Planner e executor em contas diferentes na mesma sessão | R | dois `provider:perfil` distintos no RunStore |
| N9 | Modo herdado: `nexus omp:<perfil>` com a extensão; estado Maestro no home real | T + R | `.orquestrador` só no home real |
| N10 | Privacidade: nenhum e-mail/token em RunStore, sessão OMP ou logs | O+R | busca = 0 |

Pontos a confirmar no N4/N5: se `nexus <provider>:<perfil>` repassa todos os argumentos nativos em modo não interativo sem alterar stdout, e como o Nexus sinaliza falhas de seleção de conta (código de saída/stderr), para mapear em códigos Maestro.

## 5. Ordem de execução e gates

1. V0–V4 → fechar F0.3–F0.5 → commit.
2. Correção de diretório de estado (§4.3) + N1, N2, N6 offline → commit.
3. Fase 1 (F1.x; F1.4 decide a arquitetura de entrega) → commit.
4. Fases 3 e 4 juntas (modos dependem de perfis por papel) + modo por papel do Nexus → commit.
5. Fase 2 (launcher) → commit.
6. Fase 5 (estrutura do benchmark) → commit.
7. Fases 6–8 → commit.
8. Bloco R único, com aprovação: N3–N5, N7–N9, F4.2–F4.4, F5.4. Relatório GO/NO-GO.

Cada passo: suíte inteira verde (incluindo os 31 testes originais), `scripts/validate-public.ps1`, commit e push em `feat/omp-cli`.

## 6. Decisões que dependem do usuário

- Aprovação do bloco R: quais harnesses/perfis podem receber chamadas mínimas.
- Se `:balance` (rotação de contas) deve ser oferecido no modo por papel.
- Disponibilidade de máquinas Windows/macOS para F6.4.
