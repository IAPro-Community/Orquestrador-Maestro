# Changelog

## Não lançado

- **Testes sem `bubblewrap`:** a verificação também é recusada quando um pacote ligado de fora do repositório, como com `npm link`, depende de um pacote do próprio repositório, direta ou indiretamente. Antes, os testes podiam aprovar o código original em vez da alteração.

## 1.5.0-rc.2

> **Versão de teste (`1.5.0-rc.2`).** Instale pelo canal `next`. A versão estável continua sendo a 1.3.1, no canal `latest`.

Acrescenta a skill de prontidão para produção e corrige dois problemas. As demais novidades da 1.5.0 estão na seção `1.5.0-rc.0`, abaixo, e nas [notas e guia de atualização](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/main/docs/releases/v1.5.0.md).

- **Prontidão para produção (experimental):** `orchestrate --skill production-readiness-loop` audita o projeto, corrige um item por vez e decide entre GO, GO condicional e NO-GO com base em gates comprovados e revisão independente. Retoma depois de interrupções, respeita orçamento e não aplica nem publica nada sozinho. Veja o [guia](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/main/docs/maestro-cli/8-prontidao-para-producao.md).
- **Mudança de comportamento:** uma skill dentro do projeto não substitui mais a oficial de mesmo nome. Se você personalizava uma skill oficial assim, dê outro nome à sua.
- **Testes sem `bubblewrap`:** no Windows, no macOS e em parte dos Linux, os testes de `orchestrate` e do `maestro-cli` passam a encontrar as dependências já instaladas no projeto. Se um pacote instalado depende de um pacote do próprio repositório, a verificação é recusada, exceto para pacotes ligados de fora com `npm link`, que não são checados. Veja os [limites](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/main/docs/releases/v1.5.0.md#limites-desta-versão).

## 1.5.0-rc.1

> **Versão de teste (`1.5.0-rc.1`).** Instale pelo canal `next`. A versão estável continua sendo a 1.3.1, no canal `latest`.

Corrige um problema do Windows encontrado depois da `1.5.0-rc.0`. Todas as novidades da 1.5.0 estão na seção `1.5.0-rc.0`, abaixo, e nas [notas e guia de atualização](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/main/docs/releases/v1.5.0.md).

- Windows: `doctor` e a sincronização de skills não dependem mais do comando `Get-FileHash`, que o Windows PowerShell 5.1 pode não encontrar quando é aberto a partir do PowerShell 7. O problema já existia na 1.3.1.

## 1.5.0-rc.0

> **Versão de teste (`1.5.0-rc.0`).** Instale pelo canal `next`. A versão estável continua sendo a 1.3.1, no canal `latest`.

**A IA trabalha, você decide.** Com o novo `maestro-cli`, a IA edita uma cópia do projeto, o Maestro roda os testes e mostra o resultado. Seus arquivos só mudam quando você escolhe **Aplicar**.

- **Cada modelo no seu papel:** um modelo forte planeja e um mais leve edita. A revisão é opcional.
- **Correção com limite:** se os testes falharem, são até 3 tentativas e 6 chamadas.
- **Seu assistente continua o mesmo:** o piloto `maestro-cli chat` abre Codex, Claude Code ou OpenCode em uma cópia.
- **Para quem não usa a nova tela:** instalação e desinstalação mais cuidadosas, credenciais ocultas em memória e briefing, e avisos no lugar de falhas de configuração.

O `maestro-cli` é experimental e foi validado no Linux. Antes de atualizar automações, leia "O que muda nos comandos existentes". [Notas e guia de atualização](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/main/docs/releases/v1.5.0.md).

### Maestro CLI (OMP como host opcional)

- Novo executável `maestro-cli` (o `orquestrador-maestro` continua sendo o comando principal; as mudanças nele estão em "O que muda nos comandos existentes"): abre a TUI do Oh My Pi com a extensão Maestro, ou a sessão interativa clássica quando não há OMP compatível. `maestro-cli doctor`, `install`, `update` e `uninstall` (instalação isolada de OMP 19.8.x + Bun ≥ 1.4.4; nunca toca nas instalações globais).
- Modos `native`, `maestro` e `plan`. *Tentar corrigir* reutiliza a política do Goal Loop do Maestro com limites de tentativas, chamadas e falha repetida.
- Perfil v2 com planejador, implementador e revisor independentes (harness, modelo real e conta), limites e orçamento; seletores e assistente na TUI; catálogo de modelos descobertos/configurados.
- Papéis por força do modelo: um modelo forte (Opus, GPT Astra, Gemini Neon High/XHigh) planeja, e um leve (Haiku, Luna, DeepSeek Flash) edita. Pedidos simples e a prioridade Econômico usam um planejador mediano (Sonnet, GPT Sol). Haiku e Luna não são mais sugeridos para planejar, nem pelo histórico de execuções; fixá-los manualmente continua possível. O primeiro uso passa a configurar Opus e Haiku ou Astra e Luna, o que gasta mais cota por plano. Um perfil `auto` já salvo não muda: escolha **Recomendado** em `/maestro` → **Modelos** para trocar.
- Modelos Claude sugeridos passam a ser Opus 5.6 e Sonnet 5.6; o Haiku 5.5 continua. Opus e Sonnet 5.5 seguem disponíveis para quem já os escolheu, e perfis salvos não mudam. O roteador do planejador deixa de sugerir Sonnet 4, Opus 4 e Haiku 4.
- Contas do Nexus por papel (`provider:perfil`, `:balance`), sem leitura de credenciais, sem troca automática e sem identidade no RunStore.
- Model lock verificável para Claude (stream) e Codex (registro de sessão do próprio run); sessões com Claude e Codex como planejador/implementador/revisor.
- OpenCode 2.x como executor: reconhece `opencode v2.4.6`, prova o modelo pelo export sanitizado 2.x e roda com `--standalone` (o serviço de fundo do usuário ocupa a porta fixa fora do HOME real). No Linux, cancelamento e timeout também encerram descendentes que saem do grupo de processos (o servidor privado do OpenCode usa `setsid`), o que antes deixava servidores órfãos travando execuções seguintes.
- Plano que também lista arquivos de teste ou de validação deixa de ser descartado (`PLAN_INVALID`): esses arquivos são retirados do escopo, que já não podia alterá-los. Login expirado do Claude (`authentication_failed`, OAuth expirado) passa a aparecer como `PROVIDER_AUTH_REQUIRED` em vez de `PROVIDER_EXECUTION_FAILED`.
- Uso em forma de conversa dentro do OMP:
  - texto digitado vira pedido ao Maestro; o segundo pedido continua do primeiro, inclusive sobre alterações aplicadas e ainda não commitadas;
  - perguntas são respondidas sem alterar nada; pedidos podem criar arquivos e, quando citam testes, alterá-los;
  - progresso ao vivo (`✔ Plano  ● editando form.js (12s)  ○ Testes`), Esc cancela;
  - uma autorização de cota por sessão e uma decisão no fim, com o diff: aplicar, pedir ajuste ou descartar; desfazer a última alteração aplicada;
  - testes que falham oferecem *Tentar corrigir*, que continua da alteração feita com a saída dos testes (até 3 tentativas e 6 chamadas);
  - pedidos grandes rodam em até 5 passos e terminam em um único diff;
  - conta sem cota: o Maestro mostra as outras e a mesma tarefa continua com a escolhida;
  - um menu só (`/maestro`); resta apenas `/maestro-cancel`, equivalente ao Esc;
  - no primeiro uso, instala a tela e escolhe os modelos conforme o que está instalado; erros dizem o que aconteceu e o que fazer.
- `maestro-cli` encontra a tela instalada também em terminais abertos por um perfil do Nexus.
- Tela mais limpa na instalação isolada: campo de texto com moldura, só pasta e branch na barra (sem ícones que saíam cortados, "no-model" ou dicas do modelo do OMP) e sem o diálogo de importação do Claude Code. O menu e as decisões ocupam a tela a partir do topo e quebram linhas longas. Aparência já personalizada é mantida.
- Guia de uso modular em `docs/maestro-cli/`.
- Correções de perda de trabalho: pergunta ou plano não apaga mais o resultado pendente; aplicar preserva arquivos não UTF-8 e ignora `diff.noprefix`; desfazer nunca reverte uma alteração anterior por engano; `.env` em stage não vai para a cópia do agente; uma sessão por projeto; Esc também interrompe os testes; arquivos gerados pelos testes não derrubam o passo seguinte nem o revisor; o limite de chamadas conta o revisor.
- O menu de modelos mostra só os conjuntos cujos programas estão instalados e os perfis do usuário; desfazer pede confirmação; texto recusado ou longo demais volta para o campo.
- Projeto sem scripts de teste deixa de bloquear (`VERIFICATION_COMMANDS_MISSING`): a tarefa roda, o resultado fica `needs_attention` (nunca validado) e a TUI exige revisão do diff antes de aplicar. O modo Plan nunca exige testes.
- `maestro-cli doctor`:
  - verifica se o perfil ativo tem os harnesses instalados e a conta do Nexus com login e cota;
  - verifica se a pasta atual é um projeto Git com testes;
  - passa a ler o estado pelo ambiente recebido.
- A sessão clássica usa o perfil ativo (`--profile`) e não fala mais em "Neon"/"DeepSeek" fixos.
- Agent Hub do OMP via `ctx.startAgent()` sem inferência extra no modelo do host; tokens exibidos apenas quando o harness os reporta.
- Correções da revisão do candidato:
  - se aplicar ou desfazer falhar no meio (pasta sem permissão, arquivo em uso), o projeto volta ao estado anterior; só o que o Git gravou é desfeito: um arquivo que você criou ou editou nesse meio-tempo fica como está. Se algum original não puder voltar, ele fica em `.orquestrador/runtime/recovery-*` e o Maestro avisa;
  - Ctrl+C digitado no terminal durante o `go` também encerra o agente, que antes podia continuar trabalhando no projeto;
  - memória, briefing e diagnósticos ocultam a credencial inteira em cabeçalhos `Authorization`, valores entre aspas e campos JSON; o contexto do projeto não é mais copiado para `runs.json`;
  - a política recusa `git push` e `git commit` também com caminho completo, aspas, `git.exe` e opções como `git -C pasta push`, e deixa de recusar `git commit-graph`;
  - o hook de edição mantém o projeto declarado como limite quando a sessão muda para uma pasta fora dele;
  - `uninstall` preserva `AGENTS.md` editado e, sem uma instalação do Maestro, não remove `AGENTS.md` nem skills; agentes e prompts do Codex editados também são preservados; `rollback` devolve as skills removidas pelo `uninstall` e guarda uma cópia do `AGENTS.md` atual;
  - instalações iniciadas no mesmo segundo no Linux e no macOS não compartilham mais a pasta temporária;
  - o custo informado pelos assistentes também limita novas tarefas do Goal Loop, não só as correções;
  - testes Python `test_*.py` fora de `tests/` ficam protegidos contra alteração pelo agente;
  - o instalador de uma linha instala sempre uma versão estável publicada, também enquanto um candidato está em teste;
  - `benchmark` lê e grava caminhos a partir da pasta atual, `benchmark suite` volta a executar, `compare-arms` aceita comparar a ferramenta sozinha com o Maestro, a comparação com o histórico usa só cenários presentes nos dois lados, e só execuções com o mesmo `pairId` e o mesmo modelo formam um par;
  - `--benchmark-evidence` lê snapshots de histórico sem tratar execuções aprovadas como falhas; o histórico de roteamento passa a guardar tokens e duração;
  - `maestro-cli doctor` exige Node 20.19, e não só Node 20;
  - `color.ui=always` e `diff.context=0` no Git não impedem mais copiar ou aplicar uma alteração;
  - interromper o `go` durante a execução (Ctrl+C) termina como cancelado, com código 130, em vez de "Execução concluída" com a missão em falha; dependência inexistente aparece como bloqueio, não como cancelamento;
  - aprovar o plano de reserva não falha mais com `ROUTING_CONTAMINATION` quando uma skill foi detectada;
  - `runs worker` em pasta ainda não registrada fica ocioso em vez de falhar, e começa a consumir quando o projeto é registrado;
  - no Windows, um `PLAN.md` que seja link simbólico é recusado, como nos outros sistemas;
  - mensagem JSON inválida (`null`, lista ou valor solto) não derruba mais os servidores MCP;
  - execução cancelada antes do envio é gravada como `cancelled`, e o histórico de troca de provider inclui todas as tentativas;
  - as verificações do `chat` não alcançam mais sockets do sistema (`/run`) nem o terminal do usuário;
  - no Linux com bubblewrap, as verificações usam o `node_modules` do projeto sem alterá-lo; programa ausente aparece como `VERIFICATION_DEPENDENCIES_MISSING`, separado de teste que falhou;
  - sessões longas não são mais descartadas por excesso de saída, nem execuções do Codex que se reconectaram e terminaram;
  - `src/latest.js`, `src/tools/` e nomes parecidos deixam de ser tratados como teste ou verificador;
  - duas sessões não assumem mais a mesma trava abandonada;
  - atualizar a partir de `~/.orquestrador-maestro` preserva resultados pendentes e cópias do `chat`;
  - pedidos como "corrija sem quebrar a API e adicione testes" autorizam os testes; proibir a edição de testes continua valendo;
  - com `independentReview` ativo, sessões interativas usam o próprio revisor em mudanças de alto risco, em vez de bloquear sempre;
  - o login renovado dentro do `chat` volta para o cliente, somente os tokens e sem trocar de conta; quando o cliente não informa a conta, o Maestro pergunta antes de guardar;
  - aplicar ou descartar um resultado não apaga mais edições feitas depois na cópia da tarefa; o caminho dela é informado;
  - `maestro-cli uninstall --dry-run` só mostra o que faria;
  - um teste citado pelo script de teste do `package.json` é protegido mesmo com nome sem separador, como `src/integrationtest.js`;
  - um registro pendente cuja cópia foi removida pode ser retirado em `/maestro` ou com `orchestrate --review`, sem apagar arquivos;
  - ocultar tokens JWT e e-mails em textos longos e repetitivos não trava mais a memória, o briefing nem as evidências do benchmark; o mesmo vale para credenciais nos diagnósticos;
  - `maestro-cli install` e `update` executam o npm por `cmd.exe` no Windows e informam o motivo da falha.
- Mais correções de revisão:
  - o ponto de retomada de uma tarefa que trocou de provider não é mais recusado (`CHECKPOINT_STALE_WORKTREE`) por causa dos registros do próprio Maestro, em projetos que não ignoram `.orquestrador/`;
  - o histórico de auditoria continua legível quando vários processos gravam ao mesmo tempo, e uma trava abandonada não o apaga;
  - formas abreviadas das opções do Git que executam outro programa voltam a ser bloqueadas; `NotebookEdit` com dois caminhos tem os dois verificados;
  - pasta de configuração sem permissão de leitura gera um aviso em vez de interromper o roteamento;
  - desfazer reverte só a alteração mostrada na confirmação, mesmo com outra janela aberta no projeto;
  - o modo automático executa os modelos e as contas confirmados na tela; se o perfil mudar no meio, nada roda (`PROFILE_CHANGED`), e a conta escolhida vale também no perfil integrado;
  - o diff da tela mostra linhas que começam com `++ ` ou `-- `;
  - no `chat`, os testes não podem reescrever os arquivos da proposta: o que passa é o que é aplicado;
  - Goal Loop: os limites de chamadas e tempo valem desde a primeira execução, o custo já informado conta mesmo quando falta o de outra chamada, e cada tarefa repete as verificações das anteriores na mesma worktree;
  - uma verificação com espaço no caminho do script também protege esse script;
  - falhas do Claude por limite de turnos aparecem como `PROVIDER_MAX_TURNS` com hint próprio, em vez de quota/rate limit causada pelo evento benigno `rate_limit_event`; o prompt do planejador permite leitura de arquivos sem autorizar escrita ou comandos mutantes.
- Últimos achados da revisão:
  - um resultado pendente não é aplicado sem revisão se o projeto passou a exigir revisão independente (`APPLY_REVIEW_REQUIRED`);
  - sem isolamento (Windows, macOS ou Linux sem bubblewrap), o plano é sempre confirmado antes de rodar scripts do projeto; com bubblewrap, os scripts não veem as pastas de credenciais;
  - o OpenCode é recusado como planejador ou revisor antes de qualquer chamada (`PROVIDER_ROLE_UNSUPPORTED`);
  - se o perfil ativo foi apagado, o menu abre e permite escolher outro;
  - Esc durante a consulta de contas encerra a tarefa na hora;
  - links versionados que apontam para arquivos versionados do próprio projeto continuam na cópia da tarefa;
  - no Windows, programas instalados pelo npm (`.cmd`) são iniciados sem shell; ainda não validado em uma máquina Windows real.
- Correções da segunda revisão:
  - no `chat`, os testes do projeto também não veem mais as pastas de credenciais, como `.ssh`;
  - ajustar um resultado pendente de alto risco volta a acionar o revisor quando o projeto exige revisão independente;
  - continuam protegidos os testes citados pelo `package.json` com espaço no caminho, e passam a ser protegidos os verificadores executados por `lint` e `build`;
  - Goal Loop: as verificações e o revisor também respeitam o tempo aprovado, e o revisor só roda se ainda houver chamada disponível;
  - desfazer no modo automático registra "desfeito" no histórico da conversa.

### Limites conhecidos

- **Plataformas:** a suíte completa passa no Linux, no Windows e no macOS. O uso real do `maestro-cli`, com assistentes e contas, foi exercitado só no Linux.
- **Não testado:** benchmark A/B/C/D pareado com tokens informados pelo provider (`compare-arms` é descritivo e offline) e retomada de uma tarefa interrompida em um provider real. Os testes automatizados usam providers simulados.
- **Capacidades e autonomia:** nenhum programa está certificado como *governed* ou *goal-integrated*. `goalLifecycle` e o `blockTool` do Claude continuam `unverified`, e `mcp` continua `unverified` ou `unsupported`. `resolution enforce` e a autonomia do Goal Loop ficam desligados por padrão. A deny-policy é uma barreira por padrões, não um sandbox.

### O que muda nos comandos existentes

- `go --auto` termina com código 1 quando falta uma decisão humana; cancelar a entrevista encerra o comando.
- No Windows, `update` mostra o comando para atualizar a CLI em vez de substituí-la em execução.
- O terminal gerenciado recusa comandos da deny-policy. Consultas do Git, como `git log --grep`, continuam permitidas.
- A revisão independente não recebe `.npmrc`, que pode conter credenciais, e para com `REVIEW_CONTEXT_INCOMPLETE`; arquivos só com opções comuns, como `engine-strict=true`, continuam revisáveis.
- `memory import` descarta campos fora do schema e preserva `consolidatedFrom`.
- No Antigravity, um `settings.json` da 1.3.1 nunca editado deixa de manter a confiança do workspace desligada; arquivos editados não mudam.
- As notificações usam as ferramentas do sistema e não aparecem em CI ou SSH.
- O OpenCode 2 roda com `--standalone`.
- Ao planejar `go`, o OpenCode só pode ler o projeto; uma versão não reconhecida é recusada. O novo comando `orchestrate` não aceita o OpenCode como planejador.
- `uninstall` mantém skills editadas, personalizadas ou que o Maestro não instalou. Antes, eram movidas para o backup.
- `install` acrescenta os caminhos de skills ao Grok e ao Kimi mesmo quando o arquivo só cita `skills` em um comentário.
- Atualizar a partir de `~/.orquestrador-maestro` mantém as integrações ativadas.
- O instalador de uma linha confirma que a versão existe no npm antes de alterar qualquer coisa.
- `memory import` e o briefing ocultam credenciais.
- Um arquivo de roteamento de skills inválido não derruba mais `go` e `route explain`: ele é ignorado com um aviso na saída de erro.
- O pacote npm continua trazendo os testes do Benchmark Harness, porque o script `bench:test` publicado depende deles.

### Correções e execução durável já preparadas para a linha 1.5.0

- Segurança (#121): o terminal gerenciado aplica a deny-policy; `update` instala a versão exata resolvida; `memory import` descarta campos fora do schema e promoção forjada; telemetria envia só o nome das flags; configuração 0600; cache do manual OpenAI por usuário.
- Windows (#106): `update` não tenta substituir a própria CLI em execução; mostra o comando a rodar.
- Instalação (#107): link em quarentena não trava mais `install`/`update`; o sync não move links para a quarentena.
- `verify` (#105): o limite de 64 diretórios conta apenas skills gerenciadas pelo Maestro.
- Dependências (#89): `@types/node` alinhado ao Node 20; Dependabot ignora majors que quebram esse piso.
- Roteamento e evidência: o ledger de feedback e os arquivos de evidência do projeto rejeitam symlinks em arquivo e em componentes de diretório (`.orquestrador`, `routing`, `projectId`) com `lstat` + `O_NOFOLLOW`; replay de linha agregada preserva apenas tokens derivados sem inventar saída; o model lock verificado rejeita observação de modelo não-string e o histórico do Benchmark Harness só calcula delta de tokens entre amostras trusted; `providerSummary` só valida evidência de benchmark aprovada e Run com Resolution validada; a descoberta de reuso reconhece exports de serviços Python, Go e Rust e raízes `lib`, `internal`, `pkg` e `cmd` apenas como candidato não verificado; estatísticas observadas malformadas são normalizadas sem `NaN` e campos desconhecidos não são ecoados.
- Contexto e verificação: o Context Engine limita o ledger a 4096 entradas e reporta `actualContextIds` quando o fallback do brief reintroduz itens `devstate`; o Context Ledger limita `key`, `kind` e `source`; a extração de sinais limita tokenização e serialização; authority coverage e preflight ignoram marcadores simbólicos/fora da raiz; a revisão de qualidade limita fontes a 200 arquivos/8 níveis; quando não há scripts Node, as execuções fora da conversa inferem testes para Maven, Gradle, Python/pytest, Go e Cargo, desde que a ferramenta esteja instalada (e, em Python, que existam testes e pytest). Na conversa, as verificações rodam sem rede e sem os caches dessas ferramentas: esses projetos seguem como “não verificado”, com revisão do diff.
- Persistência local e resiliência: `last-apply.json` exige objeto validado, `patch` string, `files` string[], limite de 32 MiB e `nlink === 1` (malformado falha com `UNDO_NOTHING`); histórico de conversa usa limite de 2 MiB, `O_NOFOLLOW` e `nlink === 1`; workflow state e manifesto de skills rejeitam symlinks e são bounded; `JsonFileRunStore` remove o lock recém-criado se a escrita de metadados falhar; `submission-status` falha fechado para registros/coleções malformadas; `run report` tolera coleções e `checks` malformados; a descoberta de skills limita a varredura a 4096 entradas/8 níveis e o snapshot de histórico do benchmark aplica allowlist a `validation`, `resolution`, `toolUsage` e nomes de ambiente.
- Testes de recuperação de lock usam um PID verificado como morto em vez de `999999`, evitando flakiness em hosts com `pid_max` alto.
- Privacidade (INIT-07/FND-E07): o envio de telemetria exige consentimento booleano explícito (`enabled: true`) e `consentVersion` atual; configuração parcial, tipo inválido, consentimento vencido ou desativação por ambiente não transportam eventos.
- Aplicação (INIT-02/FND-E04): `applyChange`/`settleResult` informam `undoAvailable`; a CLI OMP e o chat nativo distinguem reversão disponível de reversão indisponível e pedem inspeção manual quando o registro de desfazer não pôde ser gravado. Verificação com sinal já abortado não cria processo: retorna check falho com `failureCode: VERIFICATION_CANCELLED` sem efeitos externos. Se o cancelamento ocorrer durante a execução, ele prevalece sobre um timeout posterior e mantém o check como `VERIFICATION_CANCELLED`, sem rearmar timers de terminação.
- DAG: `LaneExecutor` serializa tarefas independentes que compartilham o mesmo workspace (incluindo o workspace padrão da missão) e só permite paralelismo entre workspaces distintos; caminhos são normalizados e o lock de workspace é liberado em `finally`.
- Processos de provider: cancelamento anterior prevalece sobre timeout posterior, sem rearmar timers de terminação; timeout anterior não é sobrescrito por cancelamento tardio.
- Execução durável: o supervisor despacha tarefas independentes em worktrees distintos em paralelo (até cinco lanes), mantendo dependências e mesmo worktree serializados; com `goalPolicy`, as lanes são serializadas para que o orçamento de chamadas/tempo seja conferido sem corrida entre tarefas; falha bloqueia só descendentes, cancelamento sinaliza todas as lanes ativas e nunca fabrica terminal com trabalho não despachado. O worker resolve o projeto pelo root físico e filtra submissões e decisões de Goal ao `projectId` correspondente, impedindo que um store compartilhado processe trabalho de outro projeto. A política bounded trata erro de falha não-string como não corrigível em vez de lançar exceção. Decisões Goal persistidas validam listas de tarefas únicas e bounded (≤32), interseção afetadas/preservadas vazia e, em `CORRECTIVE_REVIEW`, `failedTaskIds ⊆ affectedTaskIds`. O verificador confiável de aprovação confere os digests de tarefa do recibo contra as `executableTasks` do manifesto antes da admissão e de cada dispatch. Bindings de correção (`preserved`/`feedbackRuns`) rejeitam arrays e mapas acima de 32 tarefas.
- Observabilidade durável: as projeções de submissão agregam `usage` de todos os Runs vinculados (`runId` e `taskRuns`) em DAGs multi-tarefa somente quando todos têm telemetria medida; se algum Run não tiver medição, `usage` é omitido em vez de expor um total parcial. Quando há bindings por tarefa (`taskRuns`/`correction.preserved`), as mesmas projeções incluem `tasks` bounded (32 entradas, ordenado por `taskId`) com `runId`, `preserved` e status persistido (`missing` quando o Run não é legível, `unknown` quando o status não é reconhecido), sem expor caminhos, comandos, prompts ou saídas brutas.
- Observabilidade CLI: `maestro run report` passa a projetar o DAG multipartes da submissão (status por tarefa, Run preservado, verificação e provas determinísticas), bounded e sanitizado, com blockers por tarefa incompleta, verificação, Resolution e prova ausente; tarefa única mantém o formato legado.
- Meta-harness (evidência): o Benchmark Harness passou a registrar as quatro condições explícitas A/B/C/D (`vanilla`, `maestro`, `maestro-focus`, `maestro-adaptive`), falhar fechado em condições desconhecidas e oferecer `compare-arms` descritivo offline, sem promoção. A CLI de harness ganhou `harness capabilities` com schema explícito por host/versão/superfície, `claimPolicy: descriptive-only` e `promotionAllowed: false`; doctor/shim/configuração não homologam, o estado real permanece 0 governed e 0 goal-integrated.
- Meta-harness (UI OMP e preparação multi-harness): o menu da extensão OMP passou a ser orientado à missão (Começar/Harnesses/Configuração, Nova missão, Continuar de onde parei, Resultado pendente, Tarefas anteriores, Integração e Diagnóstico secundário), com telas compatíveis com 80×24/120×30, foco visível, feedback de opção oculta e respeito a `NO_COLOR`; a Integração mostra níveis honestos e oferece apenas status/rollback e dry-run. Foi adicionado o PoC Claude Code read-only isolado (`runtime/integrations/harness/claude-code-poc.js`), com argv de isolamento fail-closed, orçamento/limite de chamadas e preservação de `MODEL_LOCK_DISPATCH_UNSUPPORTED`; preparação de homologação macOS/Windows ficou pendente de execução em host alvo. ADR 0070 registra o posicionamento meta-harness e os três eixos (host/superfície, runtime provider, model provider); nenhum host é promovido por shim, doctor ou configuração.
- Governança OMP e checkpoint durável: a extensão OMP registra um hook `tool_call` que, somente com Maestro ativo, bloqueia comandos negados pela política determinística e escritas/edições fora do workspace (incluindo escape por symlink), sem tocar no OMP nativo, e grava decisões em ledger de auditoria bounded/sanitizado, que ao encher guarda um arquivo anterior e continua registrando. O guardião opcional do Claude Code aceita edições em todo o projeto quando a sessão está em uma subpasta. O checkpoint de handoff entre providers agora registra `git` HEAD e `worktreeHash` bounded (sem paths/conteúdo); o plano de retomada detecta HEAD/worktree stale ou estado não verificável fail-closed quando recebe o git atual, mantendo o contrato advisory. O estado do registry permanece 0 governed e 0 goal-integrated: são evidências de extensão/contrato, não homologação de host.
- MCP state read-only: novo servidor MCP stdio `runtime/integrations/harness/mcp-state-server.js` expõe `maestro_status`, `maestro_plan`, `maestro_checkpoint` (stale detection via git atual) e `maestro_audit`, bounded/sanitizados e sem escrita; o checkpoint usa `JsonFileRunStore` em modo read-only (sem lock/criação de arquivo) e o plano passa por sanitização de credenciais/paths preservando o layout.
- PreToolUse opt-in do Claude: o renderer de hooks ganhou `--include-pre-tool-use` (default inalterado) e o hook CLI trata `PreToolUse` com o mesmo guard determinístico, negando comandos/paths proibidos e preservando permissões nativas; `--remove` retira também o grupo gerado. Nenhum host é promovido: `blockTool` do Claude permanece `unverified` e `mcp` permanece `unverified`/`unsupported` até registro/evento real; registry 0 governed / 0 goal-integrated.

### Goal Loop e execução durável

- Cada critério de aceite pode declarar um comando de verificação aprovado; só ele prova o critério (#67).
- Correção automática limitada por `goalPolicy`, opt-in via `MAESTRO_GOAL_LOOP=bounded` (#67).
- Um worker sem o opt-in não executa correções deixadas na fila por outro que o tinha. A pausa fica gravada no RunStore e vale também para workers de versões anteriores.
- O prazo aprovado do Goal é conferido imediatamente antes de lançar o provider; vencido, nada é chamado e o motivo fica registrado.
- Se o worker morre, processos do provider que saíram do grupo também são encerrados no Linux.
- Corrigidos: id curto de tarefa corrompia o ledger; OpenCode 2.x travava headless; processos descendentes sobreviviam ao cancelamento (#48).

## 1.3.1 - 2026-12-16

- Instalador Bash: substituição de placeholders compatível com BSD sed (macOS) e GNU sed, sem executar quatro processos sed auxiliares a cada arquivo (#94). Preserva caracteres especiais e calcula escapes uma vez.
- OpenCode V2: não registra um plugin cuja dependência SDK ainda não está disponível. Se o SDK local não estiver instalado, a instalação é recusada antes de escrever qualquer arquivo e o instalador registra o host como ignorado com diagnóstico acionável; remoção e dry-run continuam disponíveis (#82).

## 1.3.0 - 2026-12-12

> Release menor sobre `1.2.1`. Acrescenta uma skill ao catálogo canônico; não altera o runtime, os instaladores nem o conjunto de skills nativas.

### Nova skill: `skill-estudio-de-sites`

- Cria um site a partir de uma descrição, melhora um site existente (com medição de antes e depois) ou recria um site aproveitando o conteúdo real. Cobre produto, negócio local, SaaS, portfólio, institucional, evento, loja e conteúdo, com a jornada e a prova de cada tipo.
- Traz os scripts `capturar` (inventário de um site existente), `paleta` (cores a partir de fotos reais), `gerar-imagens` (plano com ensaio sem gasto, teto e caderno de custos, provedores descritos em `modelos.json`), `preparar-imagens`, `flipbook` (vídeo para sequência de quadros, remoção de fundo liso e alinhamento à imagem da página), `servir` e `verificar` (capturas a cada meia tela no computador e no celular, pranchas numeradas, contraste contra o fundo real, trechos sem mudança, peso, LCP, CLS, foco de teclado, alvos de toque, comparação com uma rodada anterior).
- Inclui um esqueleto HTML/CSS/JS sem identidade (`modelo/base/`) e um módulo de efeitos ligado por atributos (`modelo/efeitos/`), ambos completos com JavaScript desligado ou movimento reduzido.
- Entra no catálogo com `maturity: experimental` e `mirrorEverywhere: false`: é roteada por `SKILLS_ROUTER.json` e pelos aliases ("criar site", "melhorar site", "recriar site", "landing page"), mas não é copiada para os diretórios nativos mínimos.

### Limites conhecidos

- A geração de imagem não foi exercitada com chave real em nenhum provedor; `gerar-imagens` foi testado contra um servidor simulado. Os ids de modelo em `modelos.json` precisam ser conferidos na documentação do provedor antes do primeiro uso.
- Os scripts foram testados em Linux com Node 22 e Chromium do Playwright. Safari, Windows, macOS e a geração de vídeo estão **`NOT_TESTED`**.
- Nenhuma certificação de provider ou capability `goal.*` muda nesta release; o escopo homologado continua o registrado na `1.2.1`.

## 1.2.1 - 2026-11-30

> Patch release sobre `1.2.0`. Corrige dois defeitos encontrados na homologação
> real do Linux e certifica o Linux como plataforma desta release.

### Atualização a partir de instalação sem manifesto de ownership

- O `update` de uma instalação pré-1.1.0 (sem `MANAGED_FILES.json`) não preserva mais arquivos do próprio pacote por cima da versão nova. Antes, o `sync-skills.sh` antigo sobrevivia à atualização e, por aplicar quarentena incondicional, movia skills de plugins de terceiros para `skill-library/disabled-native/`. A lista de caminhos do pacote passa a ser a base de ownership: caminhos que o pacote entrega recebem a versão nova, e arquivos que o pacote não entrega (memória, `WORKLOG.md`, configuração do usuário) continuam preservados.
- Um manifesto legado V1 que lista um arquivo continua reivindicando esse arquivo, então a preservação de conteúdo declarado explicitamente não muda.

### Registry de skills

- Um diretório órfão em `~/.orquestrador/skills` que o manifesto não declara (resíduo de layout antigo) deixa de derrubar o carregamento de skills. Antes, `route explain` e qualquer comando que montasse o registry falhava com `Maestro skill banner-design must implement Skill Contract V2 natively`. O manifesto é o catálogo canônico: diretório não declarado é ignorado, e skill declarada com contrato V2 inválido continua falhando fechada.

### Homologação e certificação

- Linux homologado com evidência real: `scripts/homologate-linux-claude.sh` (issue #44) **8/8 PASS** com `claude 2.1.332 (Claude Code)` em HOME descartável, `scripts/test-install.sh --full` exit 0, e matriz de providers reais `PASS` (`codex` 0.172.0, `agy` 1.5.20, `opencode` v2.4.2; `requested: 3`, `executed: 3`, `notInstalled: 0`).
- `claude` 2.1.332 permanece **`NOT_TESTED`** nesta release: o adapter alcançou o CLI real e recebeu `stream-json`, mas a conta do host estava com o limite de cinco horas esgotado (`rate_limit_event`, `status: "rejected"`, `utilization: 1`). Não é defeito de produto e não é convertido em PASS.
- macOS arm64, Windows amd64 e um segundo host seguem explicitamente **`NOT_TESTED`** (abertos). A matriz de CI instala/verifica/roda doctor em runners Windows e macOS, mas isso é evidência de instalação, não de certificação de provider.
- Nenhuma capability `goal.*` é certificada: nenhum Goal foi criado, observado, pausado, cancelado ou recuperado por API de host, então todas continuam `unknown` e `overnight` continua `BLOCKED`.

## 1.2.0 - 2026-11-29

> Release estável. Publicada no canal npm `latest`, sucedendo `1.1.1`. A versão `1.2.0-rc.4` permanece publicada e imutável; ao promover a estável, o canal `next` é graduado para `1.2.0` porque ainda apontava para uma RC da mesma linha.

### Linha canônica migrada para `main`

- A branch `main` passa a ser a linha canônica de desenvolvimento e publicação; `v1` fica congelada como referência de compatibilidade da linha 1.x.
- `auto-tag.yml` e `release.yml` exigem `main` para qualquer release novo. `pages.yml` publica somente a partir de `main`. `homologate-release.sh` valida a ancestralidade em `main`.
- Documentação (README, `docs/installation.md`, `docs/release.md`, `docs/update-flow.md`, `CONTRIBUTING.md`, `SECURITY.md`, `ROADMAP.md`, `AGENTS.md`) alinhada à política nova; o site aponta os links de origem para `main`.
- `scripts/verify-pr.js` mantém `origin/main` como default de ancestralidade e reserva `origin/v1` para validação histórica de `v1`/`release/*`.

### Benchmark nativo (integrado de `origin/v1`)

- `benchmark-harness/src/cli/native-pair.ts` compara perfis históricos instalados no OpenCode CLI nativo.
- O driver OpenCode atribui o usage a uma única invocação completa, evitando somar parciais de execuções distintas.
- `scripts/audit-harness-instructions.js` reproduz as instruções nativas históricas a partir do git, com `tests/harness-instruction-audit.test.js` cobrindo a auditoria.

### CLI, runtime e privacidade

- O entrypoint `bin/orquestrador-maestro.js` deixa de concentrar toda a CLI: 3520 → 1378 linhas. Handlers em `cli/commands/{run,runs,project,ops,go,context}.js`, contexto compartilhado em `cli/shared-context.js`, com `dispatch` e `flushStream` no entrypoint.
- `package.json` publica `cli/`; sem isso o pacote instalado falhava com `Cannot find module '../cli/shared-context'`.
- `parseAgyUsage` é exportado como os demais parsers de provider.
- `atomicWriteFile` cria o diretório de backup do harness com modo `0700`.
- A redação POSIX do CLI do harness exige dois ou mais segmentos: `/goal` continua legível, caminhos de usuário são redigidos.
- O validador público exclui `.homologation/`.

### Correções de atualização

- O `update` deixa de confundir a reescrita de placeholders do instalador (`{{USER_HOME}}`) com edição do usuário: o arquivo gerenciado passa a receber a versão nova do pacote. Antes, `verify --strict` falhava após `1.1.1 → 1.2.0` porque o `hooks.md` do núcleo permanecia desatualizado. Edições reais do usuário continuam preservadas.
- Uma release candidate é promovida do canal `next` para `latest` pelo `update` quando a estável da mesma linha `major.minor` já está publicada. Isso complementa a graduação feita no momento da publicação (que move `next` para a estável quando ele ainda aponta para uma RC da mesma linha) e evita que uma RC fique presa a um canal que não avança. Canais `alpha`/`beta` nunca são promovidos e a promoção não cruza linhas de release.

### Performance de harness

- Retry corretivo delimitado no planner; saída rejeitada do provider nunca volta como instrução.
- Sessões nativas do OpenCode com identidade de entrega e isolamento de fila; registro V2 só após resolver o SDK, com fallback V1 e JSONC preservado.
- Permissões nativas preservadas e retenção de contexto reiniciada entre fronteiras.
- Hooks de prompt de Claude e Gemini compartilham o roteamento local; rota nativa compacta exposta ao host.
- Hidratação de projeto proporcional e remoção de leituras eager de catálogo dos espelhos nativos de skills.

### Limites

- Nenhum provider real é certificado por esta versão. macOS arm64, Windows amd64 e um segundo host continuam `NOT_TESTED`.
- `route explain` falha com `skill banner-design must implement Skill Contract V2 natively`; o comportamento é idêntico no `origin/v1` puro e não foi introduzido por esta release.
- O harness é opt-in e default OFF; habilitar uma flag não altera os contratos de admissão, aprovação ou reconciliação.

## 1.2.0-rc.4 - 2026-11-27

> Release candidate. `1.2.0-rc.3` já está publicado no canal npm `next`; `latest` permanece em `1.1.1`.

### Harness first, routing e contexto (integrado de `origin/v1`)

- Retry corretivo delimitado no planner: iteração rejeitada nunca é devolvida ao provider como instrução.
- Sessões nativas do OpenCode com identidade de entrega, resolução de localização e isolamento de fila; registro automático do V2 só após resolver o SDK, com fallback V1 e JSONC sem destruir dados do usuário.
- Permissões nativas preservadas e retenção de contexto reiniciada entre fronteiras; contratos de idioma nativo e compatibilidade de host mantidos.
- Classificação de tarefas conversacionais e preservação das configurações do OpenCode na primeira instalação; migração das instruções legadas do OpenCode sem descartar configuração do usuário.
- Hooks de prompt de Claude e Gemini passam a compartilhar o roteamento local; rota nativa compacta exposta ao host e escopo de workspace isolado.
- Hidratação de projeto proporcional e remoção de leituras eager de catálogo nos espelhos nativos de skills e nos entrypoints compactos.

### Organização da CLI

- O entrypoint `bin/orquestrador-maestro.js` deixa de concentrar toda a CLI: 3520 → 1378 linhas. Os handlers migram verbatim para `cli/commands/{run,runs,project,ops,go,context}.js`, e o contexto compartilhado (requires, parsing de argumentos, fábrica da aplicação) para `cli/shared-context.js`. `dispatch` e `flushStream` permanecem no entrypoint.
- `package.json` passa a publicar `cli/` no pacote. Sem isso o binário instalado quebrava com `Cannot find module '../cli/shared-context'`, o que quebrava `--version`, `--help` e o round-trip de `mission`.
- `route explain --compact` do roteador nativo é preservado na nova casa do handler.
- Testes que liam a fonte do CLI passaram a apontar para os módulos correspondentes, sem mudar o contrato verificado.

### Correções de runtime e privacidade

- `parseAgyUsage` passa a ser exportado pelo módulo de usage, igual aos demais parsers de provider.
- `atomicWriteFile` cria o diretório destino com modo `0700` e reaplica o modo após a criação, mantendo o conteúdo anterior das configurações do host fora do alcance de outros usuários do sistema.
- A redação de caminhos POSIX no CLI do harness passa a exigir dois segmentos ou mais: `/goal` continua legível no diagnóstico, enquanto `/home/<user>/.claude/settings.json` é redigido.
- O validador público passa a excluir `.homologation/`, que é evidência local e gitignored, e por isso derrubava `validate-public.ps1` depois de qualquer homologação.

### Correções do split detectadas pela CI

- `cli/commands/ops.js` não importava `commandExists`, quebrando `changelog` com `commandExists is not defined`.
- `cli/commands/context.js` não importava o helper `run`, quebrando `targets sync` com `run is not defined` dentro do bloco `failed`.
- O bloco `dispatch`/`flushStream` duplicado foi removido de `cli/commands/context.js`; `dispatch` e `flushStream` ficam somente no entrypoint.
- Novo `tests/cli-command-smoke.test.js` dirige os comandos da CLI que não exigem credenciais e falha em referência não resolvida. O teste foi validado reintroduzindo cada um dos dois defeitos acima.
- O caminho `targets sync` só alcança o helper compartilhado com um alvo habilitado, e converte falha de helper em item `failed` em vez de lançar; o novo teste cobre essa condição.

### Memória do projeto

- `DEV/SPECS/ACTIVE.md` passa a conter apenas a spec vigente; as specs concluídas ou superadas, incluindo o bloco duplicado da issue `#81`, foram movidas para `DEV/SPECS/ARCHIVE.md`.
- `DEV/CONTEXT.md` e `DEV/HANDOFF.md` foram sincronizados com o estado real (`v1` @ `7425e74`, 13 commits remotos integrados).

### Limites

- Nenhum provider real é certificado por esta versão. macOS arm64, Windows amd64 e um segundo host continuam `NOT_TESTED` até execução real.
- `route explain` falha com `skill banner-design must implement Skill Contract V2 natively`; o comportamento é idêntico no `origin/v1` puro e não foi introduzido por esta versão.
- O harness é opt-in e default OFF; habilitar uma flag não altera os contratos de admissão, aprovação ou reconciliação.

## 1.2.0-rc.3 - 2026-11-27

> Release candidate em preparação. Não publicada; `next` continua apontando para `1.2.0-rc.1` e `latest` para `1.1.1`.

### Coexistência com Goals nativos (experimental)

- O protocolo portátil preserva a autoridade de continuidade do harness nativo e exige evidência de aceite, sem iniciar um loop concorrente.
- O plugin OpenAI observa comandos `/goal` quando expostos ao hook de prompt, deduplica orientação e registra `Stop` como fim de turno, nunca como conclusão de Goal. Integração consultiva, sem redespacho ou certificação de lifecycle.
- Contrato compartilhado de eventos e hooks consultivos opt-in para Claude Code e Gemini CLI; plugin experimental OpenCode V2 com observação sem alteração do prompt. Comandos nativos e continuidade permanecem sob o host; nenhuma verificação externa ou correção automática é certificada.
- Merge e remoção idempotentes da configuração opt-in por JSON, preservando hooks existentes e rejeitando configurações inválidas; nenhuma escrita automática.
- CLI `harness` expõe configuração e revisão local opt-in de uma revisão Git limpa, com digest de escopo, verificações delimitadas no executor existente e bloqueio por drift. Resultado não certifica Goal externo nem autoriza continuação.
- Metadados das feature flags alinhados à versão 1.2.0; permanecem desativadas por padrão.
- Matriz de níveis e pendências de homologação em `docs/architecture/UNIVERSAL_HARNESS_COEXISTENCE.md`.

### Custo e evidência

- Custo de provider passa a registrar o valor reportado pelo próprio CLI (`total_cost_usd` no Claude, `part.cost` no OpenCode, campos forward-compatible no Codex) e mantém `null` com motivo explícito quando o uso, o preço ou a taxa de cache não permitem um total completo.
- Novo estimador com tabela de preços versionada (`docs/product/PROVIDER_PRICING.json`), casamento exato por `provider/model` e total all-or-nothing. A tabela publicada não inventa preços.
- Goal Loop grava `iterationCostUSD`, `totalCostUSD` e `costBasis`; o validador recusa custo da iteração maior que o cumulativo.

### Memória e harness

- A superfície de memória do Bridge v1 passa a ter um contrato canônico (`runtime/bridge/memory-contract.js`), validado na construção do Bridge e no gate `npm run memory:contract` dentro de `verify:pr`.
- Novo registry fechado de feature flags, default OFF, com validação estrita na escrita e rollback não destrutivo.
- Spec curta com rastreabilidade `criterion → verifier → source → task`, critérios sem verificador explícitos e duplicatas reportadas.
- Quality profiles por stack (`node`, `java`, `python`, `go`) com stack desconhecida bloqueante e build verde sem crédito para requisito funcional ou de UI.

### Homologação e documentação

- Scripts de homologação #44 para Linux/macOS e Windows, com `EVIDENCE.json`, home descartável e stub apenas sob opt-in explícito.
- Job de CI `homologation` em Ubuntu, Windows e macOS.
- Matriz opt-in de providers reais (`MAESTRO_REAL_PROVIDER_E2E=1`) com versão, OS/arch, prova de ausência de fallback silencioso, cancelamento e recuperação de claim.
- Documentação nova: `docs/product/REAL_PROVIDER_CERTIFICATION.md`, `docs/product/QUALITY_PROFILES.md`, `docs/product/PROVIDER_PRICING.json` e `docs/architecture/HARNESS_TRANCHE_2026-11-24.md`.

### Qualidade, CLI e organização do repositório

- Correções de runtime e CLI: tratamento de `budget-conflict` em `executePreparedRun` (`task.projectId`), leitura de última seção em `extractSection` (`(?![\s\S])`), rollback seguro de skills nativas (`operationPlans`), roteamento correto de `--help` por subcomando (`memory`, `benchmark`, `adapters`, `workflow-lock`, `workflow-state`), despacho de `check-recurrence`, opções `memory forget|export|import` + `--verifier`/`--verify-note` e `handleGoCommand` (`--plan`/`--auto`).
- Preservação de proveniência (`verifier`, `verifiedAt`, `verifyNote`) em `METADATA_ONLY` e aplicação de `isTrulyVerified` no ranking de visibilidade de memória; fallback `SIGKILL` e proteção JSON-RPC no servidor MCP.
- Limpeza de código morto e organização documental: remoção de arquivos e símbolos não utilizados, alinhamento da matriz de capacidades (`58` canônicas / `81` públicas) e consolidação de guias legados da raiz (`QUICKTEST.md`, `PRODUCT.md`, `DESIGN.md`, `COMPARISON.md`, `INSPIRATION_MATRIX.md`, `PROOF_PLAN.md`) em `docs/`.
- Perfis de ferramenta gerenciados pelo Maestro (`<destino>/.maestro-managed`) deixam de sobrescrever `*.json` existentes: `scripts/install-profile-file.js` faz merge profundo (template vence, chaves do usuário permanecem, arrays substituídos), copia o conteúdo anterior para o backup do install e nunca toca arquivo que não seja JSON estrito. Corrige a perda do bloco `provider` do OpenCode (`~/.config/opencode/opencode.json`) a cada reinstalação, que removia os modelos do provider Flatt da lista do `opencode models`.

### Adapters de provider corrigidos contra CLIs reais

- `agy`: a ordem dos argumentos colocava `--print` antes de `--output-format`, e o CLI real aborta com `--print took "--output-format" as its prompt` (exit 2). Todas as flags agora precedem `--print`, que fica como última flag antes do prompt.
- `opencode`: o adapter emitia `--dir <workspace>`, flag inexistente em `opencode run` (o CLI aborta com `Unrecognized flag: --dir`, exit 1). O diretório de trabalho é o cwd do processo.
- `agy` no parser de usage: o envelope real (`{ event, result: { usage, conversation_id } }`) não é o formato Claude-like, então toda execução real reportava `unavailable`. Novo parser `parseAgyUsage` lê `result.usage`/`step_update.usage` com `input_tokens`, `output_tokens`, `thinking_tokens` e `cache_read_tokens`; o custo continua `null` (`unavailable`) porque o `agy` não reporta custo.
- Regressões: ordem de flags do `agy`, ausência de `--dir` no `opencode` e parsing de usage do `agy` (com envelope real e sem usage).

### Ciclo de vida dos adaptadores e correções da auditoria

- CLI `harness status|install|update|remove|rollback|doctor` para os adaptadores opt-in: mesclagem idempotente que preserva as demais configurações e hooks do usuário, `--dry-run` sem escrita nem backup, `remove` restrito aos grupos gerados e `rollback` a partir do backup da integração.
- `install --with-harness-hooks` continua opt-in e passa a respeitar `--only` (nenhum adaptador é configurado para ferramenta excluída da seleção) e `--dry-run`.
- Backups do harness passam para `~/.maestro-harness-backups` (diretório privado, modo 0700), fora de `~/.orquestrador`, porque o instalador copia essa raiz para `~/.orquestrador-public-backups` e o conteúdo anterior das configurações do host pode conter credenciais.
- Correção do ciclo de dependência `installer.js` ⇄ `harness-hook.js`, que expunha um export parcial e quebrava o CLI direto com `editHookConfig is not a function`.
- CLI direto passa a reportar erro sanitizado (código estável e caminho redigido) em vez de mensagem crua.
- `doctor` imprime o resumo dos adaptadores de harness em todos os caminhos de plataforma, incluindo PowerShell.
- Registry: caminho de pacote que não pode ser renderizado como comando shell-safe degrada para "adaptador não configurado" em vez de lançar erro durante a inspeção.
- Documentação de coexistência, instalação, perfis de ferramenta, integração [OI], READMEs e matriz de capacidades alinhadas com a evidência observada; a nova capability `harness-adapter-lifecycle` permanece `experimental` e sem claim público. Nenhuma superfície é declarada `goal-integrated`.

### Limites

- Nenhum provider real é certificado por esta versão. macOS arm64, Windows amd64 e um segundo host continuam `NOT_TESTED` até execução real.
- O harness é opt-in e default OFF; habilitar uma flag não altera os contratos de admissão, aprovação ou reconciliação.

## 1.2.0-rc.1 - 2026-11-23

> Release candidate. Publicada no canal npm `next`; a linha estável permanece em `1.1.1` no canal `latest`.

### Execução durável de Runs (experimental)

- `runs.submit` passa a executar admissão durável real: valida plano/DAG, persiste manifesto imutável, recibo de aprovação autoverificável e ACK idempotente com `submissionId` e `requestDigest`. O ACK não inicia provider.
- Novo worker Maestro-owned (`orquestrador-maestro runs worker` e `bridge --stdio --with-worker`) com lease/fencing, `--once`, intervalo de polling e concorrência de 1 a 8.
- Dispatch multi-tarefa em ordem topológica, com um Run por tarefa, bloqueio de descendentes de tarefas falhadas, agregação terminal sobre todos os Runs e reserva atômica de até cinco worktrees.
- Goal Loop integrado ao worker: avalia `COMPLETED`, `FAILED`, `BLOCKED` e `TIMED_OUT`; `PASS` exige Resolution validada e evidência vinculada. Correções permanecem bloqueadas sem custo real medido e nunca são re-despachadas automaticamente.
- Projeções `runs.submissions.list/get/poll/cancel` com escopo de projeto, redaction, cancelamento seguro e campo opcional `usage` quando houver telemetria medida (`provider-reported` ou `derived`).
- Reconciliação de leases expirados permanece conservadora: `runs reconcile --apply` marca `RECONCILIATION_REQUIRED`, mantém a reserva e nunca redespacha.
- Documentação: novo contrato em [execução durável de Runs](docs/architecture/DURABLE_RUN_ADMISSION.md), atualização da [reconciliação](docs/architecture/RUN_RECONCILIATION.md) e da [Integration API](docs/architecture/MAESTRO_INTEGRATION_API.md).
- `version --check` não falha mais quando o canal de pré-release ainda não tem dist-tag no npm: consulta a versão exata e, na falta dela, o canal estável, informando a troca.
- Limites: CLIs reais de provider, macOS arm64, restart durante execução, dois clientes em hosts distintos, cursor replayável e paralelismo por lane continuam pendentes. A suíte completa passou na CI pública para Linux, Windows e macOS. A capability é experimental e não deve ser habilitada por padrão.

## 1.1.1 - 2026-10-18

### Correções de atualização

- Migra `SKILL_INSTALL_POLICY.json` v1 para v2 durante atualizações, mesmo quando o manifesto anterior está ausente ou registrou a política antiga como personalização. O arquivo anterior continua no backup de rollback e o relatório identifica a migração.
- Mantém personalizações feitas sobre uma política v2, evitando sobrescrever ajustes atuais do usuário.
- Mantém shims de skills depreciadas fora dos contratos nativos V2 e resolve seus redirects pelo router; o doctor do plugin OpenAI executa o hook no home informado, sem depender do estado pessoal da máquina.
- Adiciona regressões unitária e de integração para a migração v1→v2 e a verificação do núcleo atualizado.

## 1.1.0 - 2026-10-15

Versão estrutural: atualização incremental e não destrutiva (issues #38 e #39), aliases deprecated, verificação com detecção de perda, rollback, hardening de runtime e integração com o app desktop ChatGPT/Codex. Esta linha incorpora a 1.0.1 (`v1`) por merge, tornando-se descendente direta da linha estável.

### Correções de instalação e atualização (issues #38, #39)

- Fixed #39: fresh install com `--skip-skill-sync` ou `--only` parcial agora sempre cria as 8 raízes nativas e `~/.agents/skills/orquestrador-maestro/SKILL.md` (mínimo fail-closed no instalador sh/ps1).
- Fixed #38: staging transacional preserva arquivos desconhecidos, diretórios vazios e edições em arquivos oficiais; tombstones só retiram arquivos de pacote inalterados.
- `MANAGED_FILES.json` v3 compara hash da origem com o conteúdo instalado; o relatório lista arquivos adicionados, atualizados ou removidos, customizações e schemas antes/depois.
- Em arquivos oficiais editados localmente, a versão customizada continua ativa e a cópia nova do pacote fica em `update-artifacts/upstream-overrides/`, ao lado do backup, para revisão.
- Configurações legadas recebem schema v1 sem perder chaves ou valores; versões futuras não reconhecidas bloqueiam a publicação do staging.
- `sync --apply` preserva skills/arquivos desconhecidos por padrão; quarentena para `disabled-native/` só com `--prune`/`-Prune` explícito (ADR-001).
- Mirrors nativos usam `.orquestrador-managed-skills.json` v1 por raiz: árvores oficiais inalteradas são atualizadas; skills editadas ou com arquivos extras permanecem ativas, com a cópia upstream no relatório de atualização.
- Novo comando `orquestrador-maestro rollback [--to STAMP] [--list]` valida IDs reais, prepara core, configurações e mirrors nativos em uma transação reversível, preserva arquivos e overrides atuais, recusa conteúdo alterado depois do backup e permite repetir a restauração com segurança.
- `SKILL_INSTALL_POLICY.json` v2 como fonte única (`maxDirectories: 64` nas 8 raízes); fallbacks sh/ps1/verify/doctor unificados (antes 40/30 e 48).
- Paridade sh/ps1 nos tool profiles (presença + `.maestro-managed` + `--all-targets`) e aviso de execução elevada no Windows.
- Correção de `hasOnly` com sintaxe `--only=` e `runCliUpdate` com verificação anti-regressão de versão.
- `verify`/`doctor` ganham `--strict`: espelho `MUST_HAVE` completo, aliases deprecated em cada raiz permitida, auditoria de `MANAGED_FILES.json` e policy v2; `doctor --strict` sai non-zero em perda ou drift não reconhecido.

### Compatibilidade

- `skill-open-code-review` → alias deprecated para `code-review`; `skill-open-code-delegate` → alias deprecated para `skill-multiagent-orchestration` (aviso de remoção futura, issue #38).
- Catálogo público: 81 skills únicas de 187 arquivos; manifesto canônico com 58 skills (inclui as 4 skills de design da linha v1); matriz de capabilities sem contagens hardcoded.

### Hardening

- `runtime/verification/engine.js`: cap de saída 512KB, `SIGTERM`→`SIGKILL`, guards de spawn nulo.
- `runtime/providers/process-execution.js`: `BLOCKED_ENV_KEYS` expandida (AWS/OpenAI/Anthropic/GitHub/Azure/Google + `BASH_ENV`/`PYTHONPATH`) + `BLOCKED_ENV_PREFIXES`.
- `diagnostic-sanitizer`: `ASIA/ABIA/glpat-/AIza/dop_v1` + blocos PEM.
- `tool-adapters render` com `--refresh`; `benchmark run --profile official` exige `--container`; CSV com coluna `claim_eligible`.
- Instalador: detecção de binários por conteúdo (não só extensão) e guarda de newline em `--home-path`.

### App desktop ChatGPT/Codex

- `orquestrador/lib/codex-home.js`: resolve `$CODEX_HOME` (CLI e app desktop compartilham o mesmo Codex home); `doctor`/`verify --strict`/`verify-install.*` reportam divergência que deixaria skills invisíveis sem erro.
- `install` instala o plugin desktop automaticamente quando a plataforma é suportada ou o app está presente (opt-out: `--skip-desktop-plugin` / `ORQUESTRADOR_MAESTRO_SKIP_DESKTOP_PLUGIN=1`; `--only` sem `codex` e `--core-only` pulam).
- Comandos `desktop-plugin install|status|doctor|stats|remove`; hooks/MCP do plugin exigem trust manual na UI do app (limite deliberado).

### Portal e documentação

- Integra o portal React/Docusaurus e o redesign editorial da `main`, com simulador de roteamento, catálogo pesquisável de skills e páginas de arquitetura.
- Corrige os links gerados para ADRs e anchors de benchmark usados pelo índice pesquisável.

### Quick wins arquiteturais (RFC, mesma release)

- `orquestrador/PATH_CONTRACT.md`: prosa e JSON sempre com `/`; 156 linhas normalizadas; lint `path-contract` no gate.
- `npm run validate` portátil (`scripts/validate.js` com modo degradado sem PowerShell); `validate-skills.sh` com paridade ps1.
- `scripts/validate-contracts.js` + job `contracts` no CI (catálogos + testes de contrato + `test-install --full`).
- `orquestrador/POLICY_DENY.json` + `runtime/governance/policy-enforcer.js` aplicados em `verification/engine` (git push/commit, yolo, `rm` destrutivo, segredo inline, pipe-to-shell nunca executam).
- Roteamento determinístico formalizado (`normalization` + `tieBreak` no router) com teste de 18 prompts ambíguos.
- `orquestrador/SKILL_TEMPLATE.md` (Template v2: frontmatter fechado, ≤120 linhas, `references/`, regras de triggers).
- Correção do validador público em arquivo vazio (null-deref pré-existente).

### Verificação

- Novos testes: `update-preservation-1-1-0`, `policy-drift-1-1-0`, `alias-deprecated`, `path-contract`, `policy-enforcer`, `router-determinism`, `desktop-plugin-autoinstall`; `test-install.sh --full` no CI.
- Suite pós-merge: 1328 testes, 1326 passed, 0 failed, 2 skipped; `skill-catalog validate/check` + `public-skill-catalog check` verdes; `verify:pr` ALL CHECKS PASSED.

### Hardening de governança (1.1.0, fases A-C)

- **Sandbox fail-closed**: `agy` recusava silenciosamente `sandbox: "read-only"` (só aceitava `true`/"enabled") e rodava com escrita total; `opencode` não expunha controle nenhum. Novo `runtime/providers/sandbox-contract.js` — sandbox pedido e não aplicável agora **falha** em vez de degradar. `opencode` reporta `sandboxControl: false` honestamente.
- **Deny policy no spawn do provider**: as 6 regras (`git push/commit`, yolo, `rm` destrutivo, segredo inline, pipe-to-shell) agora também valem no caminho de execução do provider, não só na verificação pós-run. O prompt autoral do modelo não é varrido.
- **`hooks.enabled` marcado como não implementado** (`implemented: false`): não existe runtime de hooks; o campo não deve ser vendido como controle ativo.
- **Contrato de budget enxuto**: `maxIntelligentRetries` e `maxOverheadPercent` foram removidos — declarados e validados, porém com **zero** enforcement (falsa garantia). Restam `contextTokens`, `maxSkills` e `maxReviewers`, cada um com consumidor real e coberto por teste.
- **Durabilidade do run store**: `_flush` agora faz `fsync` do arquivo temporário e do diretório pai antes/depois do `rename` (antes o rename era atômico mas não durável).
- **Concorrência cross-process**: `_mutate` segura um lockfile exclusivo durante reload+operação. Novo `orquestrador/lib/lock-async.js` combina mutex in-process (necessário porque `acquireLock` faz busy-wait com `Atomics.wait` e deadlock intra-processo) com o lockfile cross-process.

### Segurança (follow-up documentado, fora desta release)

- `.env` com segredo vivo + identificador de chave no histórico: rotação imediata obrigatória; purga histórica (`filter-repo` + push forçado coordenado) planejada em janela separada, não executada aqui.

## 1.0.1 - 2026-10-12

### Instalação e migração do núcleo

- Unificada a raiz instalada do núcleo em `.orquestrador`, alinhando os instaladores, CLI, doctor, memória, descoberta de skills, sincronizadores e verificadores.
- `orquestrador-maestro update` agora faz backup e reaplica o núcleo automaticamente. Instalações em `.orquestrador-maestro` migram para `.orquestrador`; arquivos de memória são preservados e configurações são mescladas, com os valores da raiz canônica prevalecendo em conflitos.
- A remoção da raiz antiga ocorre depois da publicação da nova instalação. Cada execução cria um diretório de backup exclusivo em `.orquestrador-public-backups`, evitando colisões entre atualizações rápidas.
- Configurações antigas com nome `maestro-config.json` e skills de projeto no caminho legado continuam sendo lidas durante a transição; novas gravações usam a raiz e os nomes canônicos.
- Adicionada cobertura de migração para instaladores PowerShell e Bash, incluindo preservação de memória/configuração, backup e remoção da raiz antiga.
- A validação pós-atualização é explícita: execute `orquestrador-maestro verify` depois de `orquestrador-maestro update`.

### Precisão no Windows e roteamento de skills

- Corrigidas as instruções do perfil OpenCode para usar comandos PowerShell nativos, caminhos literais e a grafia exata `.orquestrador`.
- Reforçado que skills devem ser invocadas pelo ID canônico registrado em `SKILLS_ROUTER.json`, sem inventar nomes nem acrescentar texto diretamente ao manifesto JSON.
- O comando `update` preserva o comportamento de backup padrão dos wrappers nos dois sistemas e rejeita `--no-force`, opção incompatível com uma atualização.

## 1.0.0 - 2026-10-05

A V1 passa a ser a linha pública estável: branch padrão `v1`, release `v1.0.0` e canal npm `latest`. As versões 0.x e pré-releases permanecem disponíveis no histórico.

- Corrigida a contradição entre instalação não interativa e `verify`: os instaladores Windows/Linux registram os perfis aplicados em `INSTALL_PROFILES.json`, e a verificação exige somente essa seleção. Perfis registrados com arquivos ausentes ou conteúdo inválido continuam reprovando; instalações antigas sem registro mantêm a checagem completa.
- O sumário diferencia perfis solicitados, aplicados e ignorados; uma instalação sem ferramentas detectadas informa zero perfis aplicados. Fontes de perfis ausentes geram erro explícito; o problema também foi relatado pelo colaborador Leandro Lima.
- Os instaladores Unix recusam root com ou sem sudo, salvo liberação explícita; dry-run e listagem continuam disponíveis.
- Bootstraps, plugin Desktop, manifesto do produto e instruções npm/clone alinhados à versão estável. Documentada a migração de 0.x e V1 alpha/beta, incluindo reaplicação do snapshot, verificação e backup.
- A publicação testa instalação e reaplicação do pacote em home isolado. A graduação da 1.0.0 também move o canal npm `beta` para a versão estável, permitindo atualizar CLIs beta já instaladas.
- O auto-tag dispara a publicação, que distribui o mesmo artefato validado no npm e na release GitHub com checksum. Retomadas conferem a integridade do pacote já publicado e execuções da mesma tag são serializadas.
- Testes de portabilidade isolam o workspace do roteador e aceitam as mensagens de rejeição de chaves duplicadas dos parsers YAML suportados.

## 1.0.0-beta.3 - 2026-09-29

### Desktop Context Governor

- **Context Ledger:** estado mínimo por sessão/turno registra policy digest, complexidade, skills selecionadas, contadores e compact capsule sem persistir o transcript.
- **Zero-repeat policy:** `UserPromptSubmit` não reinjeta contexto Maestro quando mode/complexity/profile/skills/subagent budget não mudaram.
- **Budgets menores:** teto automático do Maestro passa para 100/140/200/300/450 tokens em MICRO/SIMPLE/STANDARD/COMPLEX/DEEP.
- **Tool Governor:** `PreToolUse` passa a governar fan-out e expansões óbvias de leitura/busca ampla; em `optimize`, scans Bash/PowerShell somente-leitura de MICRO/SIMPLE são reescritos via `updatedInput` com saída limitada, scans estruturados amplos exigem escopo menor, e STANDARD recebe orientação antes de expandir.
- **Progressive disclosure:** plugin publica somente a skill bootstrap `maestro-governor` e um MCP stdio efêmero com `maestro_route`, `maestro_context` e `maestro_skill`.
- **Compaction:** `PreCompact` grava uma cápsula curta e `SessionStart(source=compact)` reidrata apenas essa cápsula.
- **Diagnóstico:** adicionados `desktop-plugin doctor` e `desktop-plugin stats`; o doctor valida consistência entre a versão da CLI e o plugin instalado e executa um `desktop-hook` sintético pelo caminho real da CLI.
- **Contrato V1:** MCP Desktop é processo stdio iniciado pelo host; não reintroduz daemon/socket, TUI, PTY ou protocolo v2 do `cli-novo`.
- **Capability cleanup:** removido o claim órfão `vscode-client` da matriz de capacidades.
- **Release:** pacote e manifests promovidos para `1.0.0-beta.3`.
- **Idioma:** continuidade da língua da conversa preservada com uma política canônica em `orquestrador/rules.md`; `home/AGENTS.md` usa somente uma referência curta, e o sincronizador mantém a regra nos entrypoints instalados.

## 1.0.0-beta.2 - 2026-09-29

### Release cleanup — cli-novo

- Removida da linha 1.0 a superfície experimental `cli-novo`: TUI/OpenTUI, PTY persistente, daemon/socket, protocolo visual v2, panes e cliente VS Code associado.
- A CLI mantém somente o terminal gerenciado `list|start|stop`; `terminal agent|shell|attach|close` e `terminals` foram retirados.
- O Bridge suportado na V1 permanece em JSON-RPC v1 por stdio; os métodos de dashboard, agent sessions e panes não fazem mais parte do contrato.
- Removidas as dependências `@opentui/core`, `@xterm/headless` e `node-pty`, além dos testes e claims de capability correspondentes.


### OpenAI Desktop integration

- **Codex Desktop / ChatGPT Work:** novo plugin local do Maestro com lifecycle hooks oficiais e marketplace de repositório.
- **Context governance:** `UserPromptSubmit` aplica Router v3 + Complexity Gate e injeta somente uma política compacta, com teto próprio por nível de complexidade.
- **Fan-out control:** `PreToolUse` bloqueia `Agent/spawn_agent` em tarefas `MICRO/SIMPLE` no modo `optimize` quando multiagent não foi autorizado; `strict` aplica o budget em todos os níveis.
- **Compaction:** estado mínimo da sessão é preservado em `PLUGIN_DATA` e reidratado por `SessionStart(source=compact)`, sem replay do transcript.
- **Instalação pessoal:** novos comandos `desktop-plugin install|status|remove` registram o plugin em `~/.codex/plugins` e no marketplace pessoal sem substituir entradas existentes.
- **Fail-open:** indisponibilidade do CLI Maestro não interrompe Codex/Work.
- **Release:** pacote normalizado para `1.0.0-beta.2`.


### V1 Router & Design Intelligence

- **Router v3:** novo roteamento sobre Skill Contract V2 com evidência explícita, aliases, positive/negative routing, capability matching, chaining lazy e explicação de seleção/rejeição.
- **Complexity Gate:** tarefas passam por classificação determinística `MICRO | SIMPLE | STANDARD | COMPLEX | DEEP`, com budgets de skills/contexto e fan-out proibido por padrão.
- **Router v3 default:** `go` usa Router v3 por padrão, mantém a comparação com v2 sem duplicar execução e preserva `--router-version 2` apenas como rollback explícito durante a pré-release.
- **Context budget:** quando v3 está ativo, exploração do codebase obedece ao budget definido pelo Complexity Gate em vez de usar 8k fixos.
- **CLI:** novo `route explain [--json] "objetivo"` expõe intenção, complexidade, skill selecionada, evidência e budget estimado de contexto.
- **Design:** `frontend-design` passa a alias de `skill-open-design-ui`; `impeccable` mantém a skill canônica existente; adicionadas `skill-product-ux-architecture`, `skill-design-engineering-craft` e `skill-motion-design-principles`.
- **Claude Code:** as cinco capacidades de design ficam `mirrorEverywhere` e chegam a `.claude/skills` pelo sync normal do Maestro, sem fonte canônica duplicada.
- **Catálogo:** 56 skills Maestro canônicas e 79 skills públicas únicas, com 0 IDs conflitantes após sincronização dos mirrors.

## 1.0.0-alpha.1 - 2026-09-22

### V1 Skill Intelligence Foundation

- **Breaking (Maestro skills):** o manifesto canônico passa para V3 e todas as 53 skills `maestro/*` passam a exigir Skill Contract V2 nativo. Não existe fallback para os campos canônicos 0.x.
- **Compatibilidade externa preservada:** skills de biblioteca, usuário e projeto continuam aceitando seus formatos próprios e são normalizadas somente na fronteira do registry; sem routing confiável permanecem explicit-only.
- **Fonte única:** `routing.useWhen`, `routing.doNotUseWhen`, `maturity`, `context`, `outputs` e `verification` substituem metadados canônicos duplicados como `triggers`, `status`, `workflow.validation` e campos equivalentes em `documentation`.
- **Taxonomia:** capabilities passam a usar vocabulário controlado, já incluindo Git, CI, pull requests, issue resolution, refactoring, API design, performance, containers, Kubernetes, build tooling, developer environment e legacy modernization.
- **Catálogo:** 53 skills Maestro classificadas explicitamente em 15 Core e 38 Domain; catálogo público passa a 76 skills únicas e 0 IDs conflitantes.
- **Engineering Quality:** nova `skill-engineering-quality` Core detecta stack/framework/tooling antes de agir e aplica baseline multi-stack por delta para formatter, lint/static analysis, tipos/compilação, testes, build, hooks e CI, delegando UX, upgrades, debugging e E2E às skills especializadas.
- **Product Documentation:** `skill-deep-wiki` evolui sem criar ID concorrente: passa a cobrir discovery baseado em evidência, inventário de capacidades, README/TL;DR, Quick Start, guias, API/CLI/configuração, documentação operacional, visual evidence planning, coverage e documentation drift; mirrors públicos permanecem autocontidos e sem conflito.
- **Governança:** novo behavior harness, auditoria `skills:contract-audit:strict` e gate obrigatório no CI.
- **Instalação:** bundle canônico é montado e validado em staging antes do swap para o destino; falha de publicação restaura o diretório anterior quando possível.
- **CI:** stacked PRs em `feature/*` e `feat/*` passam a executar tests/benchmarks, evitando galhos intermediários sem validação completa.
- **Planejamento:** adicionados rollout shadow/rollback, segurança do Context Compiler, progressive disclosure, coverage de capacidades do desenvolvedor e definição explícita dos contratos SemVer da 1.0.

## 0.5.0 - 2026-09-22

Esta versão inaugura o Maestro Resolution Engine e consolida o hardening de execução, evidências, memória, telemetria e persistência entregue no PR #23.

- Orquestração: execução passa a ser solo por padrão; apenas o perfil explícito `multiagent` permite fan-out. Operações mecânicas de Git/VCS continuam solo mesmo sob solicitação de perfil multiagente, e child agents identificados em contrato solo geram `delegation.violation` e impedem `validated`.
- Resolution: `verification.skipped` deixa de ser publicado como falha e não conta mais como prova por omissão: somente um skip explicitamente marcado como `not_applicable` pode satisfazer uma Task sem validators/DoD verificável. O estado interno `pending` não vaza na projeção pública, falhas do LaneExecutor preservam a classificação canônica e crashes de provider capturam o ChangeSet antes do handoff.
- Benchmark: OpenCode usado pelos workflows oficiais fica fixado em `opencode-ai@1.18.31` enquanto o driver permanecer no contrato JSONL v1; upgrades de geração exigem revisão explícita do driver.
- CI: o piso declarado do runtime passa a ser testado diretamente com Node.js 20.19.0 em vez de um Node 20.x flutuante.
- Compat: requisito mínimo do runtime corrigido para Node.js 20.19+. O pacote é CommonJS e consome `@clack/prompts` ESM; 20.19 é o primeiro Node 20 em que `require(ESM)` fica habilitado por padrão, evitando instalações aceitas pelo `engines` mas incompatíveis em runtime.

- Deps: `@clack/prompts` 1.x, `@xterm/headless` 6, `@types/node` 26, `tsx` 4.23.15 (TypeScript 7 revertido: 176 erros; `uuid` 14 irrelevante — só transitivo).
- Memória: `export`/`import` com revalidação e sem herança de confiança; opt-out por projeto via `DEV/memory-policy.json` (`capture`, `excludedPaths`).
- Contexto: `SemanticRanker` com scoring determinístico local (overlap de tokens, sem inventar fatos) e `localOnly` fail-closed.
- Security (memória): `--verified` sozinho não verifica mais — vira `verifiedClaimed`; `verified:true` exige `--verifier` (+ `--verify-note`) e `promote --apply` para `DEV/` exige verificador e `verifiedAt`.
- Security (memória): o predicado vale em leitura e escrita — linhas legadas com `verified:true` sem verificador passam a contar como não verificadas em `search`, `stats`, `timeline`, `retention`/`prune`/`dedupe` e no label do brief; `verifiedAt` inválido degrada para claim; `consolidate()` herda o escopo das fontes (sem override).
- Security (memória): redação cobre segredos nus (AKIA, glpat-, gho-/ghu-, EC/OPENSSH, AIza); injeção checada em todos os campos (throw explícito); `consolidate()` com policy; `forget --id`; teto de 4000 em `details`; adapters com default-deny e `record()` resiliente.
- Fix (contexto): `ContextBudget` aplica o teto a críticos (ordem de prioridade mantida, nunca vazio) e mede objetos via JSON; `SemanticRanker` com `providerId` configurável e `localOnly` fail-closed (LOCAL_ONLY_VIOLATION).
- Security (memória): gate `<private>` passa a cobrir `files/tags/source`; `consolidate()` aplica `CapturePolicy` e só herda `verified` se todas as fontes forem verificadas com verificador.
- Security (brief): entradas de memória episódica têm tags `episodic-memory` sanitizadas (sem break-out do wrapper); `projectId` do brief usa `gitCtx.repositoryId` como fonte única (corrige seção de memória vazia em projetos não-git).
- Benchmark (evidence gate): `run-report.json` passa a registrar `evidence.{executionType,reproducible,isolated,publicClaimEligible}`, `validation.passed` e `usage.tokenSource`; `isClaimEligibleRun` exige proveniência ancorada (imagem + `containerId` do daemon) e consistência `isolated===container`; `orchestratePair`/`pair` respeitam `--container` (padrão: com container).
- Benchmark: removidos 11 `.js` compilados versionados em `benchmark-harness/src/` (sombra do `.ts`); `.gitignore` bloqueia `src/**/*.js`.
- CLI: `--help` sem linhas duplicadas (`runtime`, `tui`) + teste anti-duplicata.
- Docs: `docs/benchmark.md §9.5` reescrito para espelhar `isClaimEligibleRun`.
- Skills: snapshot Codex publicado passa a incluir `skill-frontend-excellence` (Nativa, estava ausente), `skill-watch-evidence` e `skill-melhorar-ux-ui-por-referencia`; `skill-impeccable` ressincronizado com a fonte canônica.
- Skills: `skill-catalog validate` agora falha se skill `mirrorEverywhere` estiver fora do snapshot `codex/skills` + novo `tests/skill-snapshot.test.js`.
- Install: `--dry-run` passa a listar sync/discovery/chmod/logs planejados em vez de omitir; uninstall reverte mirrors do `sync --apply`, faz backup integral no Windows (antes: só mapeados) e `Copy-ManagedDirectory` recusa destino fora da raiz.
- Install: `install.ps1` honra `-NonInteractive` (só ferramentas detectadas) e `-AllTargets`, recusa elevação de Administrador, usa `pwsh` quando disponível; bootstraps exigem Node 20.19+ de verdade.
- Fix: extensão VS Code (`extensions/vscode-maestro/`) passa a ir no pacote npm (`files[]`).
- Chore: novo `npm run validate:paths` para `scripts/validate-git-paths.js` (antes órfão); `tsx` atualizado para 4.23.15.
- Docs: índice OpenCode declara tabela como atalho + roteador como fonte completa; perfil mimo ganha regras de índice/verificação; troubleshooting cobre `PTY_UNAVAILABLE` e troca `curl|bash` por baixar-inspecionar-executar.
- Added: skill de melhoria de UX/UI por screenshots e referências visuais, com contrato visual, modos de análise/prompt/implementação e validação baseada em evidências.
- Added: registro sob demanda no catálogo e roteador, documentação e testes de seleção textual sem dependência de uma API específica de visão.

### Compatibilidade

- Requisito mínimo do runtime: Node.js `20.19.0` ou superior.
- A versão `0.5.0` contém mudanças observáveis no ciclo de resolução, no contrato de evidências e na persistência; consumidores devem revisar integrações que dependem de estados de execução.

## 0.4.4 - 2026-09-20

Esta versão publica o catálogo público completo de skills do Maestro, com deduplicação determinística e atualização automática durante a instalação.

### Skills e instalação

- Publicadas 75 skills únicas e invocáveis no pacote, provenientes de 174 arquivos de skills versionados.
- Adicionado manifesto público com hashes, precedência de fontes e registro de duplicatas sombreadas.
- O roteador, o inventário instalado e o instalador passam a trabalhar com o mesmo catálogo público deduplicado.
- Diretórios de cache de plugins, worktrees e estado local deixam de ser tratados como catálogo público ou fonte de skills instaláveis.
- Atualizados os bootstrap installers, a documentação e os testes para a release `0.4.4`.

### Verificação

- Validação pública e de skills aprovada.
- Testes direcionados de catálogo, roteamento e registro aprovados.
- Empacotamento npm verificado com `npm pack --dry-run`.

## 0.4.3 - 2026-09-20

Esta versão consolida o alinhamento do produto com a implementação e fecha pontos de drift identificados no PR #20.

### Produto e documentação

- Roadmap, posicionamento, brief, especificação, glossário e README agora distinguem com precisão o que está entregue, parcial ou planejado.
- A matriz canônica de capacidades deixou de depender de metadados gerados, revisões fixas e contagens manuais; os relacionamentos passam a ser derivados do manifesto.
- Corrigidas referências obsoletas do benchmark-harness e documentada a elegibilidade correta de execuções em container.
- Adicionada a invariável de taxonomia `runtimeProvider => integrated => compatible`, com validação de providers e adapters sem duplicidade.

### Runtime e segurança

- `safeEnvironment` agora filtra sempre as variáveis reservadas, inclusive quando nenhum ambiente explícito é fornecido.
- A evidência de execução em container passa a consultar a fonte correta (`environment.container`).
- O servidor socket documenta a recuperação do ciclo de vida após `ECONNRESET`.

### Verificação

- Adicionados testes para evidências, caminhos de documentação, taxonomia de capabilities, providers integrados, adapters duplicados e sufixos de comandos.
- CI, benchmarks, security scan, empacotamento e smoke tests passaram antes e depois do merge do PR #20.
- Documentação para iniciantes: nova jornada numerada em `docs/START-HERE.md` (entender → instalar → configurar DEV/ → primeira skill → verificar) com mapa de onde encontrar cada informação.
- Novo exemplo guiado `docs/skills/primeira-skill.md` com `skill-repo-health` (pedido pronto, saída esperada e checklist de verificação).
- `docs/skills/README.md`: seção “Como ler uma página de skill (para humanos)”; `docs/skills/choose.md` linka o exemplo guiado; `docs/README.md` e `README.md` apontam para o Comece aqui.
- `QUICKTEST.md`: seção de benchmark corrigida para `benchmark-harness/` (`bench:list`/`bench:validate`); paths `benchmarks/*` removidos.
- `orquestrador/TUTORIAL.md`: marcado como documento histórico com ponteiros para os guias atuais.

## 0.4.2 - 2026-09-20

Esta versão alinha a documentação de produto ao código entregue, incorpora o hardening crítico do runtime e amplia a integração com ferramentas compatíveis.

### Runtime e segurança

- Bloqueada a injeção de variáveis de ambiente reservadas durante a execução de processos.
- Endurecidos os servidores stdio e socket com recuperação de exceções, serialização de handlers e limite de 1 MiB por linha de entrada.
- Adicionado fallback de `SIGTERM` para `SIGKILL` após 5 segundos no gerenciador de terminais.
- Corrigida a limpeza de worktrees órfãos quando a inclusão de arquivos Git falha.
- Execuções em container deixaram de ser elegíveis para claims de evidência pública sem proveniência adequada.
- A extensão VS Code passou a reconectar a ponte e liberar seus recursos corretamente.

### Produto e compatibilidade

- Publicada a matriz canônica de capacidades, especificação do produto, posicionamento, casos de uso, glossário e brief do Maestro.
- Registrado o Freebuff como ferramenta compatível, com catálogo de entrypoint/adaptador, instalação `--only freebuff`, alias de sincronização para `.agents/skills`, verificação persistente e documentação de uso após reinício/publicação.
- Adicionado `FreebuffAdapter` para eventos estruturados de ferramentas e subagentes, sem assumir um modo headless que o CLI oficial ainda não estabilizou.
- Atualizados os documentos técnicos, de benchmark, privacidade, telemetria e roadmap para refletir a implementação atual.

### Verificação

- Suíte completa, smoke, empacotamento, validação pública/skills, benchmarks, auditoria de dependências e scan de segurança aprovados.
- CI pós-merge confirmado em Ubuntu com Node 20, 22 e 24 e em Windows/macOS com Node 20 e 24.

## 0.4.1 - 2026-09-19

Esta versão endurece a publicação pública e a verificação multiplataforma para ambientes Windows com estado local do runtime.

### Windows e publicação pública

- O estado local em `.orquestrador/` e `orquestrador/runtime/` passa a ser ignorado e excluído das varreduras públicas do espelho sanitizado.
- A validação pública agora percorre a árvore sem seguir reparse points/symlinks e poda diretórios locais antes de escanear texto e JSON, evitando lentidão e falsos positivos causados por worktrees do Windows.
- A fixture de telemetria usa um sentinel sintético que não é confundido com segredo pelo scanner público, mantendo a cobertura de que prompt e completion nunca são persistidos.

### Verificação multiplataforma

- A suíte completa passa a rodar também nos jobs oficiais de Windows e macOS, em Node 20 e 24, além da cobertura Linux existente.
- Mantidos os gates de smoke, benchmark, privacidade pública, skills, empacotamento, auditoria de dependências e `verify:pr`.

## 0.4.0 - 2026-09-14

Esta versão reúne a evolução controlada do Maestro e a geração de briefs de contexto com seleção por relevância e proveniência verificável.

### Contexto eficiente

- Corrigida a redação de erros do Git para não revelar caminhos locais; briefs agora preservam subseções dos snapshots, specs e seções de estado.
- `context brief` passou a selecionar fatias por snapshot em vez de concatenar arquivos do início: `DEV/HANDOFF.md` entrega só o snapshot mais recente, `DEV/SPECS/ACTIVE.md` o bloco YAML do contrato + seções de objetivo/estado/aceite, `DEV/CONTEXT.md` as seções de estado (ou a cauda). Prioridade por arquivo e fair share evitam que um documento grande omita os demais.
- O resultado `--json` traz `manifest` com proveniência (`headCommit`, `contentDigest`, `strategy`, `range`, `digest`, `sourceDigest` por entrada) e reconhece specs com bloco `change:` (`state.mode = "pue"`, `state.workItem`).
- Novo `context section --path FILE --heading TEXT` para carregar uma única seção/cláusula sob demanda (lazy-loading de autoridade).
- Novo `context brief --since COMMIT` com o delta do Git (commits, arquivos, `diff --stat`).
- Novo `scripts/context-brief-benchmark.js` (antes/depois em um projeto real, com verificação de informação obrigatória) e fixture `tests/fixtures/pue-project-fixture.js`. Em um repositório de governança real, o contexto obrigatório de boot caiu de ~43k para ~3k tokens estimados sem perder work item, snapshot, próxima ação ou estado.

### Maestro

- Adicionados vínculos de ancestralidade entre objetivos e tarefas, contratos de resultado e revisões estruturadas de plano com trilha de aprovação.
- Introduzidos orçamentos cognitivos determinísticos e revisão independente somente leitura, opt-in e orientada por risco.

### Skills e documentação

- Evoluídos o manifesto e o roteador de skills, com catálogo pesquisável, receitas e referências geradas.
- Publicada a skill de excelência frontend com fluxos, validações e fixtures de QA visual.

### Verificação

- A suíte completa passa a rodar em Ubuntu, Windows e macOS com Node 22 e 24; os smoke tests multiplataforma continuam cobrindo empacotamento e CLI.
- Rejeições de plano preservam o grafo ativo, revisões pendentes obsoletas são descartadas e a revisão independente recebe o patch completo antes de aprovar.
- O teste de eventos por socket agora sincroniza com a inscrição confirmada, evitando falso timeout em runners Windows lentos.
- A checagem de catálogo normaliza separadores de caminho no teste para manter a suíte portátil no Windows.
- O entrypoint de descoberta de design system converte caminhos locais em URLs `file://` portáveis no Windows.
- A detecção de executáveis Windows reconhece ferramentas instaladas por arquivos `.cmd`, e o teste de contexto usa uma origem Git determinística entre sistemas.
- Os testes de ciclo de vida usam `node-pty` no macOS e corrigem a permissão executável do helper nativo empacotado; scripts de instalação são autorizados somente para `node-pty@1.1.0`, e testes de providers comparam caminhos físicos resolvidos.

## 0.3.5 - 2026-09-11

Esta release corrige o alinhamento de versão dos instaladores bootstrap para o pacote publicado.

### O que mudou

- Atualizados os bootstrap installers PowerShell e shell para a versão `0.3.5`.
- Mantidos os gates de qualidade, benchmark, segurança, instalação e compatibilidade multiplataforma da release anterior.

### Verificação

- Suíte Node completa em Windows e Linux/WSL.
- Matriz oficial de smoke em Ubuntu, Windows e macOS com Node 20 e 22.
- Validação pública, skills, auditoria, smoke, empacotamento e contrato dos instaladores.

## 0.3.4 - 2026-09-11

Esta release integra os gates de qualidade e endurece a execução multiplataforma do Orquestrador Maestro.

### O que mudou

- Adicionados gates de engenharia, benchmark e validação de cenários para a integração do PR 13.
- Corrigida a validação de cenários, o isolamento do harness e a resolução de diretórios de telemetria no Windows.
- Tornada a suíte principal determinística em ambientes com muitos processos, preservando cobertura multiplataforma.
- Atualizados os testes de segurança, empacotamento e smoke para a publicação do pacote.
- Alinhadas as versões dos bootstrap installers com a release `0.3.4`.

### Verificação

- Suíte Node completa em Windows e Linux/WSL.
- Benchmark: validação, typecheck, build e testes.
- Validação pública, skills, auditoria, smoke e `npm pack --dry-run`.
- Matriz oficial configurada para Ubuntu, Windows e macOS em Node 20 e 22.

## 0.3.3 - 2026-09-09

Esta release adiciona o roteamento Architecture First por classe de risco.

### O que mudou

- Declaradas as classes de risco trivial, local, estrutural, integração, segurança/compliance e domínio crítico.
- Tornada explícita a cadeia obrigatória de pré-código para mudanças de alto risco, com preflight e ADR.
- Mantido o gate arquitetural opt-in e compatível com projetos DEV legados.

## 0.3.2 - 2026-09-09

Esta release corrige falsos positivos da validação pública em ambientes de CI.

### O que mudou

- Nomes genéricos de contas de runners (`runner`, `runneradmin`, `github-actions`, `buildkite` e `jenkins`) não são tratados como dados pessoais quando o scanner detecta o perfil do ambiente.
- Nomes concretos de usuários continuam sendo bloqueados pela validação pública.
- O pacote, os instaladores e a documentação ficam alinhados na versão `0.3.2`.

### Verificação

- Validação pública em Windows e PowerShell Core/Linux.
- Validação das skills, suíte Node completa, smoke test e `npm pack --dry-run`.

## 0.3.1 - 2026-09-09

Esta release corrige a validação pública no PowerShell Core executado em runners Linux.

### O que mudou

- A validação de caminhos usa a API de caminhos relativos multiplataforma do .NET, evitando a conversão incorreta de caminhos Unix em URIs relativas.
- O pacote, os instaladores e a documentação ficam alinhados na versão `0.3.1`.

### Verificação

- Validação pública e validação das skills em Linux.
- Suíte Node completa, smoke test do pacote e `npm pack --dry-run`.

## 0.3.0 - 2026-09-09

Esta release adiciona gerenciamento seguro de integrações para as ferramentas instaladas e corrige falhas de portabilidade identificadas na revisão do PR 8.

### O que mudou

- Adicionados detecção, ativação, sincronização e remoção seletivas de targets com estado persistente e proteção de ownership.
- Corrigidos os testes de integração em macOS, onde diretórios temporários podem usar links simbólicos gerenciados pelo sistema.
- Marcadores legados continuam reconhecidos, enquanto marcadores desconhecidos são preservados como arquivos do usuário.
- O workflow de release valida um único artefato imutável antes do smoke test e da publicação no npm.
- O teste dos wrappers PowerShell usa uma árvore DEV temporária, mantendo a suíte compatível com o checkout público sanitizado.

### Verificação

- Suíte Node completa, validação pública e validação das skills.
- Smoke test do pacote e `npm pack --dry-run`.
- Auditoria de dependências sem vulnerabilidades conhecidas.

## 0.2.8 - 2026-09-08

Esta release corrige a perda intermitente de registros durante gravações concorrentes no Windows.

### O que mudou

- Corrigida a aquisição do lock de memória para tratar corretamente `EPERM`/`EACCES` como contenção quando outro processo mantém o arquivo aberto no Windows.
- Mantida a proteção contra permissões realmente inválidas: a espera continua limitada pelo timeout do lock e retorna erro se não houver progresso.
- O worker do teste concorrente agora falha imediatamente quando uma gravação não é persistida, evitando mascarar uma execução como `99/100`.

### Como verificar

```bash
node --test tests/e2e-isolation.test.js
npm test
npm run validate
```

O cenário de gravação concorrente foi executado isoladamente 30 vezes consecutivas após a correção, sem perda de registros.

## 0.2.7 - 2026-09-08

Esta release torna a verificação de atualização explícita e evita diagnósticos ambíguos quando uma instalação local e o `latest` do npm estão em versões diferentes.

### O que mudou

- Adicionado `orquestrador-maestro version --check`, que consulta diretamente o `latest` publicado no npm e informa a versão instalada, a versão disponível e o comando de atualização quando necessário.
- O comando `update` agora informa qual versão da CLI npm ficou instalada antes de reaplicar os arquivos no home do usuário.
- Documentado o fluxo de diagnóstico para diferenciar cache/ambiente antigo de ausência real de uma nova versão.
- Mantidas as correções de compatibilidade do Windows e a distribuição da `skill-premium-web-experience` introduzidas na `0.2.6`.

### Como verificar e atualizar

```bash
orquestrador-maestro version --check
orquestrador-maestro update
orquestrador-maestro verify
orquestrador-maestro doctor
```

Se o check informar que existe uma atualização, use:

```bash
npm install -g @iapro/orquestrador-maestro-cli@latest --force --prefer-online
orquestrador-maestro version --check
```

Se o `latest` e a versão instalada forem iguais, a resposta `A CLI já está atualizada.` é o comportamento esperado.

### Verificação da release

- Testes direcionados de CLI e compatibilidade aprovados.
- Consulta real ao registry validada com `version --check`.
- Suíte completa aprovada: 653 testes executados, 643 aprovados, 10 ignorados e 0 falhas.
- Validação pública e das skills aprovada, com 50 skills verificadas.
- Smoke test do instalador aprovado.
- `npm pack --dry-run` aprovado para o pacote `@iapro/orquestrador-maestro-cli@0.2.7`.
- Auditoria de produção aprovada, sem vulnerabilidades reportadas.

## 0.2.6 - 2026-09-08

Esta release adiciona uma camada completa para experiências web premium e corrige o fluxo de atualização da CLI no Windows.

### Destaques

- Adicionada a skill canônica `skill-premium-web-experience` para criar, redesenhar ou transformar sites em experiências premium, cinematográficas e orientadas à conversão.
- O catálogo, os aliases, o roteador, as chains e as cópias públicas foram atualizados para distribuir a skill de forma consistente entre as superfícies do Maestro.
- A composição entre skills ficou explícita: estratégia premium, sistema visual, padrões de interface, guardrails de UX, polimento focal, pesquisa/validação e lanes independentes.
- Corrigido o `update` no Windows para executar `npm.cmd` por meio do `cmd.exe`, evitando o erro `spawnSync npm.cmd EINVAL`.
- A skill premium passou a ser incluída explicitamente no tarball do pacote npm.

### Como usar a experiência premium

Uso automático: descreva a intenção com expressões como `site premium`, `redesign de site`, `landing page sofisticada`, `site cinematográfico`, `experiência web` ou `scroll storytelling`. O roteador selecionará a skill de estratégia e coordenação.

Uso explícito: invoque `/skill:skill-premium-web-experience` e informe:

1. o negócio e o público;
2. o objetivo principal de conversão;
3. o conteúdo, as provas e os ativos disponíveis;
4. referências visuais e restrições técnicas.

O fluxo recomendado cobre inspeção do projeto, descoberta do negócio, narrativa, direção visual, hero, storytelling no scroll, movimento, conversão, prova/confiança, responsividade, acessibilidade, performance, implementação e QA visual em `320x568`, `390x844`, `768x1024`, `1024x768` e um desktop representativo.

`skill-open-design-ui` cuida do sistema visual e dos tokens; `skill-modern-ui-patterns`, dos componentes e estados; `skill-frontend-ux-guardrails`, do gate final; `skill-impeccable`, do polimento focal; `skill-browser-agent`, da pesquisa/validação; e `skill-multiagent-orchestration`, somente de lanes independentes quando justificadas. A capacidade opcional de efeitos de scroll deve degradar progressivamente quando não estiver instalada.

### Atualização da CLI

```bash
npm install -g @iapro/orquestrador-maestro-cli@latest
orquestrador-maestro update
orquestrador-maestro verify
orquestrador-maestro doctor
```

No Windows, `orquestrador-maestro update` agora contorna a limitação de execução direta do shim `npm.cmd` e reaplica a versão atualizada no home do usuário.

### Verificação da release

- 652 testes executados, com 642 aprovados, 0 falhas e 10 ignorados por limitações específicas do ambiente.
- Validações pública e de skills aprovadas.
- Pacote conferido com `npm pack --dry-run`, incluindo a nova skill nas três superfícies distribuídas.
- Auditoria de produção sem vulnerabilidades (`npm audit --omit=dev`).

## 0.2.5 - 2026-09-08

- Integrada a skill `skill-watch-evidence`, adaptada do Watch Skill, ao catálogo, aliases, chains e roteador do Maestro.
- Documentado o fluxo local-first para evidências de vídeo, áudio e tela, incluindo OCR, transcrição, timestamps, índice persistente e veredito determinístico.
- Adicionadas guardas de privacidade, instalação e saída explícita para mídia, além de regressões de roteamento para os novos gatilhos.
- Corrigida a resolução do envelope de aliases no planejador, preservando compatibilidade com os formatos existentes.
- Atualizadas as versões fixadas nos bootstraps PowerShell e Bash para instalar a release `0.2.5`.

## 0.2.4 - 2026-09-04

- Corrigido `orquestrador-maestro update` para atualizar primeiro a própria CLI global para `latest` e reaplicar os arquivos da versão nova.
- Mantidos `--dry-run` e `--list-targets` como modos somente leitura, sem atualização do pacote npm.
- Documentado o fluxo simplificado de atualização e adicionada regressão para impedir atualização global em dry-run.

## 0.2.3 - 2026-09-04

- Ajustada a matriz de testes nativos do Ubuntu para Node 20 e 22, que são as versões suportadas pelo backend OpenTUI no runner.
- A CLI comum continua declarando compatibilidade com Node 18; os testes completos de TUI/PTY ficam concentrados nas versões com suporte nativo comprovado.

## 0.2.2 - 2026-09-04

- Corrigida a compatibilidade do planejador CommonJS com `@clack/prompts` usando a versão CJS suportada `0.11.0`.
- O workflow de testes Ubuntu agora instala Bun para executar os testes de ciclo de vida da TUI OpenTUI.

## 0.2.1 - 2026-09-04

- Corrigido o instalador PowerShell para ignorar o estado local em `orquestrador/runtime` e diretórios reparse, evitando cópias gigantes ou travamentos ao instalar a partir de um clone de desenvolvimento.
- Backup e desinstalação passaram a usar a mesma enumeração segura do instalador.
- Bootstraps PowerShell e Bash alinhados ao pacote publicado `0.2.0`.
- Adicionadas regressões para o contrato de versão e exclusão do runtime local.
- Mantido `node-notifier` 10.0.1 e fixado `uuid` 11.1.1 via `overrides`, removendo as vulnerabilidades reportadas pelo `npm audit` sem retirar as notificações da CLI.
- Adicionado teste de compatibilidade da API de notificação e da versão segura de `uuid`.

## 0.2.0 - 2026-09-04

Esta é uma atualização maior, que incorpora a maior parte da evolução proposta nos PRs #5, #6 e #7. O PR #7 é o eixo principal da entrega, especialmente pela memória episódica, pelo benchmark e pela ampliação da CLI.

### O que mudou para quem usa o Maestro

- O Maestro agora consegue guardar decisões, descobertas, problemas e resultados importantes do projeto para reutilizá-los em sessões futuras.
- O contexto passa a ser filtrado por projeto, workspace, branch e tarefa, reduzindo a chance de misturar informações de trabalhos diferentes.
- A CLI ganhou comandos para registrar, pesquisar, consultar linha do tempo, promover, deduplicar, consolidar, limpar e verificar a memória.
- A CLI ganhou comandos de benchmark para listar cenários, executar medições e validar fixtures.
- Tarefas complexas podem ser refinadas e divididas em etapas antes da execução, com planos persistidos e revisão explícita.
- O runtime central organiza projetos, workspaces, terminais, providers, missões, execuções, eventos e recuperação após falhas.
- Providers como Codex, Claude, OpenCode e AGY passam a seguir uma interface comum, facilitando a troca e a comparação de agentes.
- O Maestro acompanha o ciclo da execução e oferece verificação posterior para confirmar se o resultado atende ao objetivo.
- Foi adicionada uma interface de cockpit/TUI para acompanhar projetos, tarefas, skills, atenção, gates e terminais quando o ambiente suportar esse modo.
- Mudanças arquiteturais ou de maior risco podem passar por um gate específico antes de serem executadas, sem alterar o fluxo legado por padrão.
- Workflows, tarefas, eventos, gates humanos, retries, artefatos e workspaces ganharam contratos declarativos e compatíveis com os formatos anteriores.

### Benchmark e evidência

- O benchmark inclui cenários reproduzíveis, condições comparáveis e validação de evidência para evitar conclusões baseadas em execuções inválidas.
- A CLI oferece `benchmark list`, `benchmark run` e `benchmark validate`.
- O benchmark sintético usa fixtures locais e não exige chaves de API.
- O smoke test de providers reais é opcional e exige credenciais configuradas pelo mantenedor; seus resultados ficam locais e não são publicados.
- Os resultados devem ser interpretados como evidência para cenários específicos, não como promessa geral de qualidade, economia ou produtividade.

### Compatibilidade, segurança e qualidade

- Os comandos e fluxos legados continuam disponíveis; as capacidades novas são aditivas e opt-in quando envolvem planejamento, gates ou integrações externas.
- A memória local não publica prompts, conteúdo de projeto, tokens, logs ou caminhos privados.
- O lock de memória ganhou verificação de processo, liveness, identidade e expiração configurável para operações concorrentes.
- Foram corrigidos casos de retenção, poda, deduplicação, escopo de branch, validação HTTPS, URLs base e detecção de injeção em prompts.
- A integração contínua passou a cobrir Linux, Windows e macOS, com testes completos no Linux e smoke tests nos demais sistemas.
- Verificação local desta entrega: 635 testes aprovados, 0 falhas e 10 testes ignorados por dependências/limitações específicas de ambiente; validações pública, de skills, empacotamento e ciclo instalado aprovadas.

### Migração

- Usuários da versão anterior podem atualizar com `npm update -g @iapro/orquestrador-maestro-cli`.
- Depois da atualização, execute `orquestrador-maestro changelog`, `orquestrador-maestro update`, `orquestrador-maestro verify` e `orquestrador-maestro doctor`.
- Para usar a memória e o contexto por projeto, inicialize ou mantenha a estrutura `DEV/` do projeto conforme a documentação.
- Nenhuma chave de API é necessária para usar a memória local, o planejamento determinístico, a CLI ou o benchmark sintético.

### Detalhes técnicos e correções incluídas

- **Unified Git Context Resolver**: consolidates repository, workspace, branch, detached, and head commit into a single `getGitContext()` call across all entry points.
- **Branch-Based Scoping**: observations automatically inherit branch, workspace, and task context for visibility and search filtering.
- **Visibility Policy**: scope-aware ranking that filters observations by repository, workspace, and branch; promotes verified and marked-as-done observations.
- **Task Classifier**: classifies intent into `trivial`, `bounded`, `complex`, `resumed`, `investigation` with NFD accent normalization for cross-platform consistency.
- **Concurrency Lock**: PID-based lock with identity verification, liveness checks, and configurable max-age (default 5 minutes) for safe parallel operations.
- **Memory CLI Commands**: `record`, `search`, `show`, `timeline`, `stats`, `list-projects`, `status`, `promote`, `dedupe`, `retention`, `prune`, `consolidate`, `cleanup`.
- **Benchmark CLI Commands**: `list`, `run`, `validate` for scenario execution and fixture validation.
- **Adapter Scope Awareness**: adapters now receive `projectRoot`, `gitContext`, and `taskId` for scope-aware behavior; `DEFAULT_OBSERVATION_TYPE_MAP` centralized in adapters/index.js.
- **Benchmark Engine Hardening**: `isClaimEligibleRun()` per-run eligibility check, benchmark schema `evidence` field for reproducibility tracking.
- **Merge-Blocker Cleanup**: prompt injection regex (removed `g` flag), retention negative slice protection (`Math.max(0, ...)`), prune `keepVerified` partition logic, stale lock identity verification, xKiro HTTPS validation, `validateBaseUrl()`.
- **CI Multiplatform**: Ubuntu (Node 18/20/22) full tests, Windows (Node 20/22) smoke, macOS (Node 20/22) smoke.
- **Test Suite**: 193 tests passing, 0 failures, 1 skipped; regression test suite covering all hardenings.
- **Runtime e CLI**: integração aditiva das camadas de runtime, providers, planejamento, verificação, workspaces, terminais e cockpit.
- **Documentation fixes**: corrected benchmark file paths, CLI examples using `orquestrador-maestro memory` CLI, added missing memory commands to CLI reference, fixed `head` → `headCommit` in memory-scopes.md, updated ai-memory-integration.md to mention built-in episodic memory.

## 0.1.27 - 2026-08-30

### Novos CLIs de programação assistida

- Adicionado suporte de perfil e instalação para MiMo Code (`mimo`), Kimi Code (`kimi`) e Grok Build (`grok`).
- Incluídos os componentes `mimo`, `kimi` e `grok` no `--only` dos instaladores Windows, Linux e macOS.
- Adicionados pontos de entrada globais seguros em `.mimo`, `.kimi-code` e `.grok`, sem copiar autenticação, sessões, caches ou histórico.
- Atualizados README, documentação de perfis, palavras-chave do pacote e matriz de ferramentas suportadas.

## 0.1.26 - 2026-08-28

### Autopilot mais robusta e recuperável

- Reestruturada a skill `autopilot` nos dois espelhos públicos: `codex/skills/autopilot/` e `orquestrador/skill-library/codex-skills/autopilot/`.
- Adicionado preflight obrigatório com leitura de `AGENTS.md`, memória compacta `DEV/`, baseline de branch/status/diff, stack, comandos disponíveis e limites de dados/produção.
- Adicionados limites explícitos contra commit, push, merge, publicação, deploy, exclusão, reset e efeitos externos sem autorização específica.
- Fortalecido o modelo de execução com ledger persistente, checkpoints de recuperação, ownership por tarefa, dependências e regras seguras para paralelismo.
- Cada critério de aceitação agora precisa de evidência observável ou de uma dependência de validação humana explicitamente registrada.
- QA reorganizado em camadas: existência, relevância, comportamento focado, regressão/integração e verificação de fronteiras de segurança.
- Revisão independente agora exige severidade, caminho/símbolo, evidência e ação; achados importantes exigem correção e re-review delimitado.
- Quando reviewers ou MCPs não estão disponíveis, a skill executa uma revisão adversarial local e registra a limitação, sem presumir aprovação.
- Handoff final ampliado com resultado, comandos executados, evidências, limitações, decisões, riscos residuais e próxima ação.

### Referências incorporadas

- Padrões de ledger, revisão por tarefa e recuperação inspirados em `obra/superpowers`.
- Práticas de contexto de repositório e lint/test inspiradas em `Aider-AI/aider`.
- Configuração declarativa e execução autônoma observadas em `SWE-agent/SWE-agent`.
- Isolamento e avisos de acesso ao filesystem observados em `OpenHands/OpenHands`.

### Verificação da release

- `quick_validate.py`: aprovado nos dois espelhos da skill.
- `scripts/validate-skills.ps1`: aprovado; 48 skills.
- `scripts/validate-public.ps1`: aprovado.
- `git diff --check`: aprovado.
- Os dois espelhos da `autopilot` têm hashes SHA-256 idênticos.
- Nenhum artefato não rastreado existente (`orquestrador/runtime/` e `skill-showcase.html`) foi incluído nesta release.
- GitHub: commit `bf87856` e tag `v0.1.26` publicados em `main`.
- npm: publicação tentada pelo workflow `33209366051`, mas bloqueada com `E404` no registry porque o token do ambiente `npm-release` não tem permissão efetiva para publicar no escopo `@iapro`.
- Estado npm confirmado: `latest` permanece em `0.1.25`; nenhuma versão `0.1.26` foi publicada.
- Ação necessária para concluir: conceder ao token do ambiente `npm-release` acesso de publicação ao escopo `@iapro` e reexecutar o workflow da tag `v0.1.26`.

## 0.1.25 - 2026-08-20

### Skills conversacionais selecionadas

- Adicionada `skill-impeccable`, uma adaptação conversacional para pedidos de melhoria visual, UX, acessibilidade, responsividade e polish de frontend.
- Adicionada `skill-scope-control` para identificar expansão de escopo em diffs, PRs e alterações misturadas, sempre em modo somente leitura por padrão.
- Adicionada `skill-doublecheck` para checagem de afirmações, fontes, atualidade e risco de alucinação, com modo pontual por padrão e modo contínuo somente sob pedido explícito.
- Adicionada `skill-threat-modeling` para threat modeling defensivo com STRIDE-A, ativos, fluxos de dados, fronteiras de confiança e priorização de riscos.
- Adicionada `skill-skill-development` para criar, revisar e manter skills com gatilhos naturais, divulgação progressiva, metadados, aliases e validação.
- Adicionados gatilhos em linguagem natural, aliases em português e cadeias controladas para uso sem comandos técnicos.
- Mantidos os artefatos externos como referências/adaptações opt-in; nenhum hook, CLI, modo persistente ou instalação externa é ativado silenciosamente.

### Catálogo, sincronização e segurança

- O catálogo canônico passou a validar 48 skills, com manifests, router, aliases, chains, índice e espelhos sincronizados.
- A validação pública passou a excluir corretamente worktrees temporários de `orquestrador/runtime/worktrees` das varreduras públicas, sem apagar nem publicar estado local.
- Atualizados `DEV/WORKLOG.md`, `DEV/VERIFY.md` e `DEV/HANDOFF.md` com o resultado, limites e evidências da entrega.

### Verificação da release

- `scripts/validate-public.ps1`: aprovado.
- `scripts/validate-skills.ps1`: aprovado; 48 skills.
- `scripts/check-dev-gates.ps1 -Strict`: aprovado.
- `npm test -- --runInBand`: 26 testes aprovados.
- Roteamento conversacional testado para escopo, fontes, threat modeling, criação de skills e melhoria de interface.
- Workflow de release tornado idempotente para não tentar republicar uma versão já existente no npm; actions de checkout/setup-node atualizadas e requisito de autenticação 2FA documentado.

## 0.1.24 - 2026-08-17

### Workflows retomáveis e seguros

- Adicionados `workflow-lock generate|validate` para gerar locks determinísticos e versionáveis em `DEV/WORKFLOWS/`.
- Adicionados `workflow-state init|get|validate|approve|advance` para manter cursor local-only em `.local/orquestrador/workflow-state/`.
- Adicionados `WORKFLOW_LOCK_SCHEMA.json` e `WORKFLOW_STATE_SCHEMA.json`, com digest SHA-256, referências de proveniência e separação entre pacote instalado e projeto consumidor.
- Escritas de lock/state são atômicas; sobrescrita exige `--force`, paths inseguros são rejeitados e drift bloqueia a operação.
- Gates humanos exigem aprovação explícita e os comandos permanecem descritivos, sem executar adapters, providers ou efeitos externos.

### Compatibilidade e verificação

- Mantidos os schemas legados e os comandos existentes sem alteração de semântica.
- Adicionados testes de round-trip, drift, gates, isolamento de `.local/` e proteção contra overwrite.
- Atualizados README, documentação de workflows e contratos de tarefa/workspace.
- 24 testes automatizados aprovados; validação pública, skills e empacotamento aprovados.

## 0.1.23 - 2026-08-14

### Sincronização de skills entre clientes

- Corrigida a disponibilidade de `code-review` no OpenCode/DANTE, sincronizando a skill compatível para `.opencode/skills`.
- O sincronizador agora aceita diretórios nativos de compatibilidade por cliente, sem espalhar workflows específicos do Codex para outras ferramentas.
- Corrigida a prioridade das fontes nativas do Codex para preservar skills oficiais atualizadas do runtime, incluindo `.system`.
- Alinhados os sincronizadores PowerShell e Bash e documentada a auditoria completa de sincronização.

### Verificação

- 361 entradas de sincronização verificadas, sem divergências.
- 42 skills canônicas validadas, doctor sem problemas de roteamento e 22 testes automatizados aprovados.
- Validação pública, empacotamento e `git diff --check` aprovados.

## 0.1.22 - 2026-08-12

### Adaptadores de ferramentas AI-native

- Adicionado o catálogo `orquestrador/TOOL_ADAPTERS.json` para Junie CLI, Goose, OpenHands, Continue, Cline, GitHub Copilot CLI, Ollama e LM Studio.
- Adicionado `orquestrador-maestro adapters` com comandos de listagem, inspeção de caminhos, validação e renderização segura.
- Adicionado renderizador de projeto para Junie, Goose e OpenHands, com `dry-run` por padrão, `--apply` explícito e preservação de arquivos existentes.
- Mantido fora do escopo o gerenciamento de autenticação, modelos, provedores, MCP, extensões, sessões, cache, logs, histórico e bancos de dados.
- Adicionados testes de contrato e fixtures temporárias para os adaptadores P0.

### Verificação

- 22 testes automatizados aprovados.
- Validação pública, validação de skills, gates DEV estritos, empacotamento e `git diff --check` aprovados.
- Corrigida a resolução de `--project-path` relativo nos helpers `init-dev`, `compact-worklog` e `check-dev-gates`, inclusive na CLI instalada globalmente.

## 0.1.21 - 2026-08-12

### Evolução de workflow e coordenação

- Adicionado o Workflow Schema v2, preservando os campos legados e acrescentando etapas, eventos, gates humanos, retry manual e referências de workspace.
- Adicionado `orquestrador/TASK_SCHEMA.json` para padronizar tarefas, status, dependências, subtarefas, artefatos, aprovações e sessões de execução.
- Adicionado `orquestrador/WORKSPACE_SCHEMA.json` para descrever branches, worktrees, isolamento por repositório e executores sem publicar caminhos locais.
- Adicionada documentação da relação entre workflow, tarefa e workspace em `docs/task-and-workspace-contracts.md`.
- Adicionada cobertura de contrato em `tests/orchestration-contracts.test.js`.

### Compatibilidade e segurança

- Os novos contratos permanecem descritivos e opt-in; não executam agentes, não criam integrações obrigatórias e não autorizam efeitos externos.
- Paralelismo exige isolamento explícito, e commit, push, publicação e compartilhamento continuam sendo gates separados.

### Verificação

- 16 testes automatizados aprovados.
- Validação pública e validação de skills aprovadas.
- `git diff --check` aprovado.

## 0.1.20 - 2026-08-11

### Correção de funcionamento

- Publicado o fix que preserva o diretório de invocação ao executar os helpers DEV, fazendo `--project-path .` funcionar também na CLI instalada globalmente.
- Incluída regressão para a chamada da CLI a partir de um projeto externo.

## 0.1.19 - 2026-08-08

### Correções de funcionamento

- Corrigida a validação do `doctor` para aceitar skills nativas do Codex/OMX usadas como ponto de entrada de perfis, incluindo `phase-loop` com `plan`.
- Corrigidos os wrappers PowerShell de `check-dev-gates`, que falhavam ao receber `-Strict` e, em um dos caminhos, repassavam indevidamente o nome do comando ao parser.
- Adicionado teste de regressão dos dois wrappers PowerShell no Windows.
- Documentados os avisos de subagente, autenticação MCP e sandbox do Codex/DANTE.

### Verificação

- 12 testes automatizados aprovados.
- Validação pública, skills, gates DEV estritos, smoke test de instalação e auditoria de dependências aprovados.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades.

## 0.1.18 - 2026-08-06

### Evolução do workflow

- Adicionado o perfil opt-in `phase-loop`, inspirado em fluxos por fases como GSD, para organizar `discuss`, `plan`, `execute`, `verify` e `ship` sem alterar o caminho padrão.
- Adicionado o contrato declarativo `orquestrador/WORKFLOW_SCHEMAS.json` com workflows para construção, segurança, pesquisa e onboarding.
- Adicionada documentação de adoção gradual em `docs/workflows.md`, mantendo provedores e integrações opcionais.

### Contexto e verificação

- O briefing de contexto agora resume o estado de `DEV/`, incluindo fase, próxima ação, riscos e artefatos relevantes, respeitando o orçamento de caracteres.
- Adicionado um gate dedicado para validar hierarquia de `DEV/`, estado de fase, artefatos e documentação, com wrappers PowerShell e Bash.
- Adicionada cobertura de regressão para briefing, gates, workflows, catálogo de skills e execução em modo dry-run.

### Governança de skills

- O catálogo passou a aceitar metadados opcionais de proveniência e workflow, preservando fallback compatível para skills legadas.
- Adicionados schemas públicos para validar manifestos e registros de uso das skills.
- Os bootstraps PowerShell e Bash foram alinhados com a versão publicada `0.1.18`.

### Verificação

- `npm test`
- `npm run validate`
- `scripts/check-dev-gates.ps1`
- `git diff --check`
- `npm pack --dry-run`

## 0.1.17 - 2026-08-06

### Corrigido

- Corrigida a descoberta de skills no OpenCode: `orquestrador-maestro` agora possui metadados válidos, é sincronizada para todos os clientes roteados e não é mais marcada como diretório extra. Correção identificada a partir da dica de Felinto e Hector Noya (Mentorados).

## 0.1.16 - 2026-08-06

### Corrigido

- Corrigida a descoberta de skills no OpenCode: `orquestrador-maestro` agora possui metadados válidos, é sincronizada para todos os clientes roteados e não é mais marcada como diretório extra. Correção identificada a partir da dica de Felinto e Hector Noya (Mentorados).

- O bootstrap do Windows agora usa um prefixo npm estável no perfil do usuário, evitando que `fnm` direcione os binários para um diretório temporário de sessão durante atualizações.
- O fluxo de instalação e atualização preserva os launchers globais dos clientes, incluindo o OpenCode, após a troca de versão do Node.js.
- Os bootstraps Windows e Unix agora apontam para a mesma versão publicada da CLI (`0.1.16`).

## 0.1.15 - 2026-08-06

### APIs e skills

- Atualizadas oito skills de integração com APIs: AbacatePay, Stripe, Google Workspace, Evolution API, ElevenLabs, provedores de IA, Resend e Meta Ads/WhatsApp.
- AbacatePay v2 passou a ser a orientação padrão para novos projetos; rotas v1 e eventos `billing.*` ficaram explicitamente delimitados como legado.
- Adicionados limites de versionamento, endpoints atuais, eventos, requisitos de segurança, idempotência, licenciamento e links para documentação oficial.
- A skill de Meta Ads deixou de tratar um objetivo de campanha como universalmente superior e passou a exigir validação do fluxo atual da conta.
- Corrigido o detector de mojibake do catálogo para aceitar UTF-8 legítimo em português sem perder a detecção de texto quebrado.

### Verificação

- `scripts/validate-public.ps1`
- `scripts/validate-skills.ps1`
- `scripts/check-dev-gates.ps1`
- `git diff --check`

## 0.1.14 - 2026-08-05

- Adicionado briefing de contexto econômico para carregar apenas o contrato e a memória operacional necessários à intenção do Maestro.
- Mantida a experiência conversacional; o briefing é uma capacidade interna e os comandos existentes continuam compatíveis.
- Adicionados testes automatizados para orçamento, priorização e exclusão de histórico sensível.

Todas as mudanças relevantes do Orquestrador Maestro estão documentadas aqui.

## Correção pós-release - 2026-08-05

- Os bootstraps públicos agora instalam a CLI `0.1.13`, alinhada à versão atual do pacote, em vez de fixarem a versão antiga `0.1.11`.

## 0.1.13 - 2026-08-03

### Segurança

- Adicionada esteira defensiva com Gitleaks, Semgrep, OSV-Scanner, Trivy e Strix opt-in.
- Adicionados scripts PowerShell/Bash, documentação e workflow de verificação em Pull Request.
- Mantidos testes dinâmicos e pentest agentivo fora da execução automática, exigindo alvo e autorização explícitos.

## Unreleased - 2026-07-28

### RFCs e memória opcional

- Adicionada a convenção pública de RFCs em `docs/rfcs/`, separando proposta, decisão, implementação e verificação.
- Adicionadas RFCs iniciais para contrato de memória entre agentes, provider opcional e captura com privacidade.
- Adicionado o guia de integração opt-in com `ai-memory`, mantendo `DEV/` como fonte de verdade e sem dependência obrigatória no pacote.

### Contribuição comunitária
- Adicionada a skill `improve-codebase-architecture`, de Eduardo Queiroz, para análises arquiteturais com relatório HTML decisório, diagramas, comparação de impactos técnicos e de produto e referências em português.
- Kiver Teixeira (`kivervinicius`) relatou a perda de contexto entre sessões no Cursor e ajudou a direcionar a criação do comando `/maestro` para reidratação do contexto do Orquestrador.

### Persistência
- Criado o contrato canônico `orquestrador/PERSISTENCE.md`, aplicado aos entrypoints do Codex, OpenCode, Claude, Cursor, Gemini, Windsurf e Antigravity.
- Os verificadores agora exigem o contrato de persistência e confirmam que os perfis globais apontam para ele.
- Fernando Bolzan conduziu esta atualização para tornar a persistência do Orquestrador Maestro explícita e compartilhada entre os softwares.

## 0.1.12 - 2026-07-22

### Corrigido

- O Cursor agora instala o comando `/maestro` em `.cursor/commands/maestro.md` para reidratar o contrato global e o contexto ativo de `DEV/` quando uma sessão perde continuidade.
- A instalação e os verificadores PowerShell/Bash agora validam a presença do comando de recuperação de contexto.

### Contribuição comunitária

- Kiver Teixeira (`kivervinicius`) foi reconhecido pelo relato que direcionou essa correção de continuidade entre sessões.
## 0.1.11 - 2026-07-20

### Corrigido

- No macOS/Linux, instalação e desinstalação agora fazem backup somente dos arquivos gerenciados pelo Orquestrador dentro dos perfis das ferramentas.
- Sessões, autenticação, caches, bancos locais e demais arquivos pessoais em `.codex`, `.claude`, `.cursor`, `.gemini` e perfis equivalentes não são mais copiados para `.orquestrador-public-backups`.
- Os testes completos agora criam uma sessão pessoal sentinela e comprovam que ela não é copiada nem removida durante instalação e desinstalação.

## 0.1.10 - 2026-07-20

### Corrigido

- O bootstrap macOS/Linux agora valida Node.js 18+, recusa root, tolera `SHELL` ausente e seleciona apenas prefixos npm completamente graváveis.
- O bootstrap Windows agora recusa sessão elevada, valida Node.js 18+ e faz fallback seguro quando o prefixo npm protegido não pode ser criado ou escrito.
- A versão instalada é confirmada por `npm root -g`, evitando suposições incorretas sobre o layout do prefixo.
- A sincronização e a verificação de skills voltaram a concordar: 42 skills canônicas cabem nos limites declarados de todas as integrações.
- A fonte canônica de `skill-lgpd-brasil` foi restaurada e a skill de WhatsApp Meta Ads foi registrada no manifesto e no roteador.
- O validador do catálogo volta a passar com metadados completos nas skills canônicas.
- A auditoria de dependências ignora exemplos opcionais ausentes em vez de falhar com erro de processo.

### Testado

- Instalação completa, verificação e desinstalação em PowerShell e Bash.
- Ciclo do tarball npm: instalação global em prefixo de usuário, `version`, `install`, `verify`, `update`, `doctor` e `uninstall`.
- Compatibilidade sintática dos scripts Unix e validação pública do conteúdo do pacote.

## Unreleased - 2026-07-19

### Adicionado
- README agora possui a seção concisa `Capacidades Atuais`, cobrindo a superfície pública do sistema: instalação e atualização portáteis, ferramentas de IA suportadas, bootstrap de projetos, roteamento de skills, hooks, perfis de execução, subagentes opcionais, validação, diagnóstico, controles de privacidade e fluxo de memória operacional `DEV/`.
- README agora aponta para `CHANGELOG.md` como histórico canônico de atualizações, migrações, pesquisas, correções e contribuições da comunidade.
- README agora aponta para o diretório de pesquisas e para a documentação do fluxo de atualização, sem duplicar radares históricos extensos.
- Crédito comunitário a Eduardo Queiroz, do Grupo IAPro, pela indicação do fluxo de desenvolvimento assistido por IA de Matt Pocock, recomendado por uma desenvolvedora da Microsoft.
- Consolidada a documentação de requisitos, troubleshooting, metadados do GitHub, flags do instalador, matrizes de entrypoints e bootstrap dos clientes suportados.

### Comunidade
- `kivervinicius`: fork e PR #1 adicionaram o suporte multiplataforma para Linux e macOS, incluindo instaladores Bash, verificação Unix, inicialização de `DEV/` e sincronização de skills.
- `kivervinicius`: PR #2 consolidou a criação, o catálogo, o manifesto, a sincronização e a validação de skills canônicas.
- Bruno, do Grupo IAPro: curadoria das referências RTK e Caveman, contribuindo para economia de contexto, leitura mais seletiva e uso mais consciente de `DEV/`.
- Hector Noya e Felinto, do Grupo IAPro: curadoria de Ponytail, React Doctor e Headroom, contribuindo para gates de implementação mínima, revisão React determinística e compressão de contexto opt-in.
- Eduardo Queiroz, do Grupo IAPro: indicação do fluxo de desenvolvimento assistido por IA de Matt Pocock, recomendado por uma desenvolvedora da Microsoft.

### Alterado
- O detalhamento das melhorias recentes e dos radares de maio e junho foi retirado do fluxo principal do README e concentrado no CHANGELOG e nos documentos de pesquisa vinculados.
- O README foi mantido focado no que o sistema faz, em instalação e atualização, integrações, fluxo operacional, segurança, privacidade e contribuição.
- A data de revisão do README foi atualizada para 2026-07-19, esclarecendo que ele é a visão prática do sistema e que o `CHANGELOG.md` é o histórico detalhado.
- O histórico comunitário do fork Linux/macOS e das PRs #1 e #2 de `kivervinicius`, além das curadorias de RTK/Caveman, Ponytail, React Doctor e Headroom, foi consolidado nesta seção.
- A documentação registra o hardening do instalador Unix: evita `readlink -f`, suporta Bash antigo, preserva fontes de skills, protege remoções recursivas e aceita `--home-path` para testes isolados.

### Corrigido
- Resumos históricos duplicados foram removidos do README para reduzir divergências entre a documentação e as notas de versão.
- O texto em português, seguro para UTF-8, e o modelo de sanitização pública foram preservados.
- A orientação de troubleshooting do README foi consolidada na documentação canônica sem remover as instruções operacionais.

### Migração
- Nenhuma migração de instalação é necessária. Use o README para a visão atual do sistema e o `CHANGELOG.md` para o histórico completo antes de atualizar.

## 0.1.3 - 2026-07-15

### Adicionado
- Integração com Grok CLI para Windows, Linux e macOS por meio de `~/.grok/config.toml`, `AGENTS.md` e das raízes compartilhadas `.agents/skills` e `.orquestrador/skills`.
- `skill-optimize-images`, roteada por expressões como “otimizar imagem”, “imagem para blog”, “imagem para site”, WebP e AVIF.
- `scripts/install-grok-orquestrador.ps1` e `scripts/install-grok-orquestrador.sh` para configuração portátil do Grok.
- `skill-lgpd-brasil` como skill canônica de LGPD e privacidade em `orquestrador/skills/`, com roteamento para dados pessoais, consentimento, RIPD, direitos do titular, retenção, incidentes e transferências internacionais.
- O radar de junho de 2026 passou a incluir Ponytail, React Doctor e Headroom como referências para gates de implementação mínima, revisão React determinística e compressão de contexto opt-in.
- A seção de contribuições do README passou a registrar Hector Noya e Felinto, do Grupo IAPro, como colaboradores da trilha Ponytail, React Doctor e Headroom.

### Alterado
- README e documentação dos perfis de ferramentas agora incluem instalação, descoberta e verificação do Grok CLI.
- As skills de front-end agora incluem um fluxo inspirado no Impeccable, com contexto persistente de design, roteamento por sintomas, orientação produto versus marca, detecção de antipatters, pontuação de qualidade e gates de auditoria antes da entrega.
- A orientação de front-end agora documenta `PRODUCT.md`, `DESIGN.md`, passes como `typeset`, `layout`, `colorize`, `adapt`, `distill`, `quieter` e `bolder`, além da validação opcional `npx impeccable detect`.
- README, catálogo, aliases e roteador agora apresentam a skill de LGPD junto das rotas existentes de privacidade e SaaS.
- `docs/research/repo-radar-2026-06.md` foi reescrito com UTF-8 correto e decisões ampliadas sobre otimização de contexto, gates React e compressão reversível.

### Corrigido
- Os scripts Unix de instalação e verificação agora protegem arrays Bash vazios, mantendo `install.sh` e `scripts/verify-install.sh` compatíveis com o `/bin/bash` 3.2 do macOS sob `set -euo pipefail`.

## 0.1.2 - 2026-06-29

### Adicionado
- `skill-cobranca-automatizada-saas-abacatepay` como nova skill canônica de cobrança em `orquestrador/skills/`, com gatilhos para cobrança automatizada, régua de cobrança, fatura, dunning, expiração de trial, portal de faturas e fluxos administrativos.
- `orquestrador-maestro changelog` para exibir as notas de versão empacotadas e o fluxo recomendado de atualização.
- `orquestrador-maestro doctor` para expor o diagnóstico de instalação já fornecido por `orquestrador/doctor.ps1`.
- `orquestrador-maestro init-dev` para criar a hierarquia compacta `DEV/` com `HANDOFF.md`, `SPECS/ACTIVE.md`, `VERIFY.md` e `WORKLOG.md` curto.
- `orquestrador-maestro compact-worklog` e `orquestrador-maestro check-dev-gates` para manter a memória compacta, arquivar histórico antigo e validar o contrato `spec + handoff + verify + worklog`.
- `docs/research/repo-radar-2026-06.md` com a pesquisa de 26 de junho de 2026 sobre projetos e referências públicas.
- `docs/reference-packs.md` e `orquestrador/REFERENCE_PACKS.md` para padronizar bibliotecas locais de referência sem publicar materiais privados.

### Alterado
- README e catálogo público agora apresentam a skill de cobrança automatizada junto das rotas existentes de AbacatePay, Stripe, limites e administração.
- README agora apresenta a data de auditoria, o fluxo de atualização, o radar de junho e a stack de UX/UI baseada em `skill-open-design-ui`, `skill-modern-ui-patterns` e `skill-frontend-ux-guardrails`.
- README, `docs/project-dev-hierarchy.md`, `docs/context-economy.md`, `docs/orquestrador-reference.md`, `docs/installation.md` e `docs/npm-package.md` agora descrevem o loop determinístico baseado em `HANDOFF.md`, `SPECS/ACTIVE.md`, `VERIFY.md`, `check-dev-gates` e `compact-worklog`.
- `docs/update-flow.md` agora exige atualizar `CHANGELOG.md` e o resumo do README antes da publicação, além do smoke flow do pacote.
- `docs/npm-package.md` agora trata `changelog` e `doctor` como comandos principais, junto de install, update, verify, uninstall e telemetria.
- A orientação de contribuição agora usa `CHANGELOG.md` como histórico canônico e mantém o README como resumo rápido.
- Hooks de Claude, Cursor, Gemini, Windsurf e OpenCode agora funcionam como shims compactos e delegam o roteamento a `SKILL_EXECUTION_PROFILES.json`, `SKILL_ALIASES.json`, `SKILLS_ROUTER.json` e `SKILL_CHAINS.json`.
- `docs/context-economy.md`, `docs/orquestrador-reference.md` e README agora documentam explicitamente a arquitetura de hooks compactos.
- Instaladores e sincronizadores agora mantêm as raízes nativas de skills enxutas em todos os clientes suportados, movendo bibliotecas grandes para `.orquestrador/skill-library/` e offloadando excesso para `.orquestrador/skill-library/disabled-native`.

### Corrigido
- O conjunto nativo minimo do Codex agora preserva `orquestrador-maestro`, `doctor` e `ralplan`, evitando divergencia entre a politica enxuta de skills e os perfis instalados.
- Instalações existentes agora têm um caminho explícito de verificação pós-atualização: `npm update -g`, `orquestrador-maestro changelog`, `orquestrador-maestro update`, `orquestrador-maestro verify` e `orquestrador-maestro doctor`.
- `orquestrador/doctor.ps1` no longer treats legitimate accented UTF-8 text such as `PADRÃO` as mojibake just because it contains `Ã`.
- Validações e diagnósticos agora sinalizam catálogos antigos de hooks antes que voltem ao snapshot público ou à instalação local.
- `sync-skills.ps1`, `sync-skills.sh`, `verify-install.ps1`, `verify-install.sh`, and `doctor.ps1` agora detectam raízes nativas de skills infladas, restauram o conjunto mínimo gerenciado e deixam de empurrar centenas de diretórios para cada cliente por padrão.

### Segurança
- Bibliotecas privadas de fontes como Google Drive agora são documentadas como pacotes somente locais. Elas não são vendorizadas no snapshot público e devem ser indexadas antes da leitura pelos agentes.
- Os novos comandos da CLI seguem o mesmo modelo de privacidade: não exigem caminhos locais, conteúdo de projetos, tokens ou identificadores pessoais.

### Migração
- Usuários devem atualizar com:
  - `npm update -g @iapro/orquestrador-maestro-cli`
  - `orquestrador-maestro changelog`
  - `orquestrador-maestro update`
  - `orquestrador-maestro verify`
  - `orquestrador-maestro doctor`
- Instalações existentes com centenas de skills nativas serão compactadas durante `orquestrador-maestro update`, preservando os diretórios movidos em `.orquestrador/skill-library/disabled-native`.
- Projetos que quiserem o novo fluxo econômico em tokens devem executar `orquestrador-maestro init-dev --project-path .` e manter `DEV/HANDOFF.md`, `DEV/SPECS/ACTIVE.md`, `DEV/VERIFY.md` e um `DEV/WORKLOG.md` compacto atualizados.

## 0.1.1 - 2026-05-25

### Adicionado
- GIFs no README para instalação, fluxo de execução e atualização segura.
- `scripts/generate-readme-gifs.py` para regenerar os assets visuais com layout consistente.
- `npm run audit` e `npm run outdated:all` para auditar o pacote raiz e workspaces de exemplo com lockfiles.

### Alterado
- README reorganizado para explicar o modelo mental, a hierarquia, o uso de `DEV/` e o fluxo de atualização antes do mapa completo de arquivos.
- Dependências atualizadas dentro da janela de compatibilidade suportada pelo Node.js 18+.

### Segurança
- Auditoria npm limpa nos pacotes com lockfiles, mantendo intencionalmente upgrades incompatíveis como `better-sqlite3@12` e `express@5` fora da atualização.

### Migração
- Nenhuma migração incompatível é esperada. Usuários instalados podem executar `npm update -g @iapro/orquestrador-maestro-cli`, seguido de `orquestrador-maestro update` e `orquestrador-maestro verify`.

## 0.1.0 - 2026-05-25

### Adicionado
- Primeira versão pública no npm de `@iapro/orquestrador-maestro-cli`.
- Comandos da CLI `install`, `update`, `verify`, `list-targets` e `uninstall`.
- Snapshot público com o núcleo do Orquestrador, skills do Codex, perfis de ferramentas, hooks e documentação de instalação.

### Segurança
- Gates de validação pública para bloquear tokens, logs, caches, backups, memórias locais, caminhos reais de usuário e arquivos privados do snapshot publicado.
