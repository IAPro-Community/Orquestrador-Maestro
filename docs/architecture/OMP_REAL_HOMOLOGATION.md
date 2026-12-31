# Homologação real — contas via Nexus e harnesses oficiais (2026-12-18)

Ambiente: Linux. Harnesses: Claude Code 2.1.301, Codex CLI 0.179.0, Nexus dev. Todas as chamadas usaram os modelos aprovados (Claude Haiku, Codex Luna), prompts de poucas palavras ou um projeto descartável de 1 arquivo. Nenhum token ou credencial foi lido pelo Maestro; contas são nomeadas apenas como `provider:perfil`.

## Resultados

| Item | Resultado |
| --- | --- |
| N4 — argumentos nativos através do Nexus (`nexus claude:<perfil> -- --version`, idem Codex) | OK, exit 0. O banner do Nexus (inclui e-mail da conta) sai no **stderr**; o stdout fica limpo |
| N5 — Claude Haiku por `nexus claude:<perfil> -- --print --output-format stream-json --model …` | OK. O modelo é reportado em 3 pontos independentes (`system/init`, `assistant.message.model`, `result.modelUsage`), tokens reais em `result.usage` |
| Model lock do Claude (novo) | Verificado contra a saída real: `claude-haiku-5-5` confirmado; pedir `claude-opus-5-5` sobre a mesma saída ⇒ `MODEL_LOCK_MISMATCH`. Aliases (`haiku`) são recusados antes de executar |
| Escopo de edição do Claude, antes da ação | Haiku real: `Edit(form.js)` permitido, edição de `other.js` e Bash negados; o prompt posicional continua válido com as opções no formato `--allowedTools=…` |
| N8 — sessão completa Maestro: planejador `claude:<perfil-A>` + executor `claude:<perfil-B>` (Haiku, Haiku) | OK em 39 s: dois Runs `completed`, modelo verificado nos dois, testes finais `passed`, checkout original intacto, 2 eventos `provider.account`, nenhum e-mail no RunStore. Reproduzir: `MAESTRO_NEXUS_BIN=<nexus> node scripts/homologate-real-session.js --profile <perfil.json> --approve-real-usage` |
| N8b — Luna real: planejador `codex:<perfil-E>` + executor `claude:<perfil-B>`; e planejador `claude:<perfil-B>` + executor Luna via `codex:balance` | OK nas duas, modelos confirmados, testes `passed` (26 s e 46 s). Detalhes abaixo |
| Cancelamento através do Nexus | Teste offline com Nexus simulado: o cancelamento derruba Nexus e o harness neto (sem órfãos) |

Perfil usado (v2):

```json
{ "version": 2, "id": "haiku-haiku",
  "planner":  { "provider": "claude", "model": "claude-haiku-5-5", "account": "claude:<perfil-A>" },
  "executor": { "provider": "claude", "model": "claude-haiku-5-5", "account": "claude:<perfil-B>" },
  "limits": { "planMaxTurns": 6, "implementMaxTurns": 12, "timeoutMs": 300000 } }
```

## Codex (Luna): modelo verificado pelo registro de sessão

`gpt-6-luna` existe (listagem oficial `codex debug models`: "Fast and affordable model for easier tasks") e roda por `nexus codex:<perfil> -- exec --json -m gpt-6-luna`. O stream `codex exec --json` **não informa o modelo** (só `thread.started`, `turn.started`, `item.completed`, `turn.completed` com tokens). O modelo fica no registro de sessão do próprio thread (`turn_context.model`).

Como o Maestro verifica sem violar o isolamento das contas:
1. O `thread_id` vem do stdout do próprio run (exatamente um `thread.started`, um `turn.completed`, nenhum erro).
2. O diretório do Codex daquele perfil vem de uma interface pública do Nexus: `nexus inspect codex <perfil>` → `isolation_vars.CODEX_HOME` (nenhum outro campo é guardado).
3. O leitor abre **um único arquivo**: `sessions/AAAA/MM/DD/rollout-<data>-<thread_id>.jsonl`, regular, dentro do `CODEX_HOME` (symlinks para fora recusados, caminho relativo recusado, UUID validado, ≤ 16 MB). Só `session_meta.id` (precisa coincidir com o thread) e `turn_context.model` são lidos; conteúdo de mensagens nunca é guardado. `auth.json`, `config.toml` e demais arquivos não são abertos (teste com espiões em `fs`).
4. Veredito: modelo igual ao pedido e uma única observação ⇒ verificado; qualquer outro modelo ⇒ `MODEL_LOCK_MISMATCH`; registro ausente ou não associável ⇒ `MODEL_LOCK_UNVERIFIED` (bloqueia). Não existe modo "modelo solicitado, não confirmado".

O lock do Codex é opt-in no adapter (`new CodexAdapter({ verifyModelFromSession: true })`, ativo no registry do runtime); o construtor padrão continua sem lock, o que preserva os testes anteriores.

Evidência real: Luna planejou (`codex:<perfil-E>`) com modelo confirmado (26 s, junto com Haiku executor `claude:<perfil-B>`), e Luna implementou (`codex:<perfil-F>`, escolhida por `codex:balance`) com Haiku planejando em `claude:<perfil-B>` (46 s). Nos dois, testes finais `passed`, checkout original intacto, sem e-mail no RunStore.

Fence do Codex: sandbox de sistema de arquivos (`read-only` no planejamento, `workspace-write` na implementação) e `approval_policy="never"`; o Codex não tem lista de caminhos permitidos, então o escopo por arquivo é conferido **depois** pelo diff da sessão (o Claude, ao contrário, é limitado antes por `--allowedTools`). O prompt do executor Codex não proíbe shell: a primeira tentativa real obedeceu ao "não rode shell" do prompt genérico e terminou sem editar (`SESSION_NO_CHANGES`).

## Achados

- O banner do Nexus carrega o e-mail da conta no stderr. O Maestro filtra essas linhas na origem (`createBannerFilter`) antes de emitir/guardar a saída do provider; é defesa em profundidade, já que `provider.output` é efêmero.
- Contas `claude:<perfil-C>` e `claude:<perfil-D>` aparecem com `UNKNOWN_QUOTA`; as usadas aqui (`<perfil-A>`, `<perfil-B>`) estavam elegíveis.
- `:balance` testado em real para Codex (escolheu `<perfil-F>`, registrado como `requested: codex:balance`). Para Claude, o Nexus escolheu `claude:<perfil-A>`, que naquele instante constava `UNKNOWN_QUOTA`; o Maestro recusou (`ACCOUNT_UNAVAILABLE`) em vez de trocar de conta, e a elegibilidade reportada pelo Nexus oscilou entre execuções (`<perfil-B>` apareceu `UNKNOWN_QUOTA` por alguns minutos e voltou `ok`).
- Windows e macOS não testados. OpenCode/agy: ver a seção acima.

## OpenCode (Flatt) e agy — homologação real (2026-12-21)

Autorizada pelo responsável: agy e OpenCode, este com o provider **Flatt** já configurado no OpenCode (`flatt/deepseek-v4.1-flash`, o modelo mais leve da lista; gateway local do Flatt em `127.0.0.1:18080`, saudável durante os testes).

| Item | Resultado |
| --- | --- |
| OpenCode 2.4.6 como executor, modo `build`, modelo `flatt/deepseek-v4.1-flash` | **Concluído 1 vez**: modelo confirmado pelo export sanitizado da sessão, testes finais `passed`, 129 s, checkout intacto, sem e-mail no RunStore |
| agy 1.6.1 como planejador, `gemini-4-neon-low`, conta `agy:<perfil>` via Nexus, modo `plan` | **Concluído**: modelo confirmado (`init.model`), 30 s, nada alterado, plano gerado e validado |
| Par agy → OpenCode/Flatt completo | **Concluído** depois das correções abaixo (modo `maestro`, estratégia planejada): agy planejou numa conta `agy:<perfil>` via Nexus com modelo confirmado, OpenCode implementou com modelo confirmado pelo export, testes finais `passed`, 127 s, checkout intacto, 1 evento `provider.account` só com `provider:perfil`, sem e-mail no RunStore, nenhum processo órfão. As tentativas anteriores (300 s e 600 s) tinham estourado o limite sem eventos |

### Defeitos reais encontrados e corrigidos

1. **Versão do OpenCode** — o CLI informa `opencode v2.4.6`; o regex do MVP (`\b(\d+)\.\d+\.\d+\b`) não reconhece o `v` colado ao número e recusava o OpenCode real (`OPENCODE_PERMISSION_VERSION_UNSUPPORTED`). O shim dos testes imprimia `2.0.0`, o que escondia o defeito. Agora `toolMajor()` aceita `2.4.6`, `v2.4.6` e `opencode v2.4.6` (teste com banners reais).
2. **Prova do modelo no OpenCode 2.x** — o `step_finish` do 2.4.6 não traz provider/modelo, e o export sanitizado tem outro formato (`messages[].type: "assistant"` com `model: { id, providerID }` e `info.outcome`). O verificador passou a ler esse formato (provider **e** id precisam coincidir com o pedido; `outcome` precisa ser `succeeded`; o modelo da sessão precisa concordar com os turnos), mantendo o formato 1.x. O export usa `--standalone` (servidor privado), porque o serviço de fundo padrão do OpenCode 2.x entra em conflito de porta quando o próprio usuário já tem um (`Managed service port … already in use`).
3. Script `homologate-real-session.js`: `--mode`, `--task` e `--debug-events` (só tipos de evento).

### Travamento sem eventos: causa encontrada e corrigida

Depois da primeira execução bem-sucedida, o `opencode run` passou a não emitir nenhum evento por 200–300 s. A causa foi isolada sem nenhuma chamada extra ao modelo:

1. **Disputa de porta com o serviço do usuário.** No 2.x, `opencode run` sem `--standalone` usa o serviço de fundo gerenciado, cuja porta é fixa por usuário. Em qualquer HOME que não seja o real (perfis do Nexus, HOMEs isolados), ele tenta subir outro serviço nessa porta e falha (`Managed service port … already in use by PID …`). Medido: `opencode session list` levou 21 s até falhar no modo padrão e 1,7 s com `--standalone`.
2. **Servidores órfãos.** Com `--standalone`, o OpenCode sobe um `opencode serve --stdio` em sessão própria (`setsid`). O sinal ao grupo de processos e o `kill` do `execFile` (usado no export) não alcançavam esse servidor: três deles ficaram vivos por quase 2 h, ignorando `SIGTERM` e segurando `opencode.db`/WAL, o que travava as execuções seguintes.

Correções:

- O executor OpenCode 2.x roda com `--standalone` (servidor privado), como o export já fazia.
- `managed-process` rastreia, no Linux, os descendentes que saíram do grupo (via `/proc`, enquanto o pai está vivo) e os sinaliza junto; o PID só é sinalizado se o horário de início ainda coincidir, para nunca atingir um PID reutilizado. Teste `tests/managed-process.test.js` (falha sem a correção).
- O export do OpenCode usa o mesmo spawn gerenciado, com timeout que derruba o servidor privado.

Depois disso: OpenCode sozinho como executor concluído (170 s, modelo confirmado, testes `passed`) e par agy → OpenCode concluído (127 s). Uma execução intermediária estourou o limite de 300 s **emitindo eventos normalmente**: a latência do upstream do Flatt variou de 25 s a 157 s por turno, então o limite de 300 s do perfil pode ser curto para tarefas de 5 a 6 turnos.

Observação: no modo `build` (estratégia direta) o planejador não é chamado; para homologar o par é preciso uma tarefa sem `@arquivo` no modo `maestro` (ou `plan` seguido de implementação).

## Conversa real na TUI (2026-12-22)

`node scripts/homologate-real-tui.js --account claude:<perfil> --approve-real-usage`, OMP 19.8.2 aberto pelo `maestro-cli`, Claude Haiku nos dois papéis, projeto descartável:

| Passo | Tempo | Decisões |
| --- | --- | --- |
| 1. Tarefa aplicada (inclui a autorização da sessão) | 25 s | 2 |
| 2. Ajuste no mesmo arquivo, sobre o resultado aplicado e não commitado | 24 s | 1 |
| 3. Pergunta respondida, nada alterado | 13 s | 0 |
| 4. Teste falhou de verdade; *Tentar corrigir* continuou a edição e passou | 61 s | 2 |

9 chamadas, modelo confirmado em todas, nenhum commit na branch do projeto, nenhuma worktree ou branch sobrando, nenhum e-mail no registro.

### O que só o modelo real mostrou (corrigido)

1. **Reescrever o teste para passar.** Ao corrigir, o Haiku propôs alterar o teste. A aprovação obrigatória parou o fluxo, mas a permissão vinha do texto interno da correção, que citava "testes". A tentativa agora usa o pedido original, e testes só são editáveis se o usuário os citou.
2. **`PLAN_INVALID`.** O formato do plano falhava de vez em quando. Restrições e critérios longos são cortados em vez de recusados, resposta em prosa vira resposta, e há uma única correção com o motivo.
3. **"Aguarde" logo após o resultado.** A atualização da barra e a limpeza seguravam o próximo pedido.
4. **`UNKNOWN_QUOTA` momentâneo do Nexus** bloqueava a conta escolhida. Cota desconhecida não é cota esgotada; `EXHAUSTED` continua bloqueando.

Limites: uma execução completa sem falha, um modelo, um projeto pequeno. Não mede tarefas grandes.
