# Sessões de terminal e decisões de uso

Em 24/12/2026 testei a cópia da árvore de trabalho baseada em `6c5a685`, com as seis diferenças locais descritas na [auditoria](../06-ux-ui-audit.md). A cópia não continha históricos, perfis ou credenciais do operador. Executar a partir do repositório descartável com Node 22.17.0, Linux, Git, Bash, tmux e diretório pessoal temporário. Reservar um diretório privado separado para os sockets de tmux e limpar variáveis de contas antes dos comandos.

```bash
npm ci --no-fund --no-audit
node --test tests/cli-interactive-session.test.js
export MAESTRO_OMP_ISO="$(mktemp -d)"
export TMUX_TMPDIR="$(mktemp -d)"
sh scripts/omp-isolated-install.sh "$MAESTRO_OMP_ISO"
node --test tests/e2e/omp-tui.e2e.test.js
```

A instalação isolada trouxe OMP 19.8.2 e Bun 1.4.5. Houve avisos de compatibilidade de dependências transitivas com a versão de Node. A tela usou Bun. As contas, os modelos e os processos de IA foram simulados pelo próprio conjunto de testes. O terminal, as operações Git e os testes do projeto de exemplo foram reais. Os tempos refletem um host compartilhado sob carga. Não estimam latência de modelos nem tempo de aprendizagem.

## EVD-U02 — Decisão sem verificação

Roteiro adicional em processo Node com `tests/e2e/omp-harness.js`. Usar `startOmp({firstRun:true})` com o projeto sintético criado pelo teste, retirar somente nesse projeto o manifesto e a pasta de testes da revisão inicial e registrar a revisão na fixture. Aguardar a indicação do modelo simulado, enviar “corrigir cadastro”, confirmar uso de cota e aguardar a decisão. Pressionar Esc e encerrar com `stop()`. Nunca executar esta preparação num projeto real.

Transcrição visual de três estados do painel de 160 colunas por 50 linhas. Espaços e linhas decorativas omitidos. A conta abaixo pertence à fixture.

```text
Usar claude-haiku-5-5 (conta claude:work) nesta sessão?
As tarefas consomem a cota dessa conta.
O trabalho é feito em uma cópia; seu projeto só muda quando você aplicar.
❯ Sim, usar
  Não
↑↓ escolhe · Enter confirma · Esc fecha
```

```text
Pronto
! Sem testes: confira o diff antes de aplicar.
  form.js +1 -1
Seu projeto só muda se você aplicar. Nada é commitado.
  Aplicar no projeto
❯ Ver diff
  Pedir ajuste
  Descartar
↑↓ escolhe · Enter confirma · Esc decide depois
```

```text
Resultado guardado. Escreva um ajuste ou abra /maestro para decidir.
```

O título vem de `cli/extensions/omp/run-view.mjs`, linhas 133–147. As condições que escolhem a mensagem de verificação e o foco inicial são distintas da condição que decide o título. O foco em “Ver diff” é uma proteção útil. Não houve aplicação involuntária no ensaio.

## EVD-U05 — Sessão clássica

A suíte isolada passou 23 de 23 casos em 109,119 segundos, sem pulos. Inclui recusa do uso de modelo ou do plano, execução fora do escopo, bloqueio por divergência de modelo, falhas de teste e autenticação. Além disso, repeti os cenários `success` e `quota` a partir da função `fixture` de `tests/fixtures/interactive-session/setup.js`. Usei o ambiente da fixture e o comando `node bin/orquestrador-maestro.js session --project-path PROJETO --profile neon-deepseek`. Foram seis entradas por cenário.

```text
1
Rejeitar nome vazio e preservar interface
sim
sim
/tests
/exit
```

Na primeira execução, saída 0, o plano listou objetivo, arquivos, restrições, aceite e verificação antes da segunda autorização. O diff alterou `form.js` e os quatro testes passaram. A worktree foi preservada, com aviso anterior de que a sessão clássica não aplica a alteração. O comando de consulta repetiu a saída dos testes.

Na segunda, saída 1, o executor sem cota gerou a seguinte sequência abreviada, sem alteração do arquivo.

```text
Modelo observado: não comprovado [bloqueado]
MODEL_LOCK_UNVERIFIED
Saída do agente: 1
BLOQUEADO: PROVIDER_QUOTA_OR_RATE_LIMIT — PROVIDER_QUOTA_OR_RATE_LIMIT
(sem alterações)
Testes: skipped
```

Comparar `cli/commands/session.js`, linhas 109–115, com os textos existentes em `cli/extensions/omp/hints.cjs` e no [guia de problemas](../../maestro-cli/5-problemas.md). A opção de menu da TUI precisa de equivalente textual no modo clássico.

## EVD-U06 — TUI experimental

A suíte `tests/e2e/omp-tui.e2e.test.js` passou 14 de 14 cenários em 167,616 segundos, sem pulos. O driver cria perfis isolados e um servidor HTTP local para o modelo simulado, além de sessões de terminal descartáveis. O primeiro acesso testado é o da extensão com OMP instalado e assistente inicial do host pré-configurado. Não cobre o download interativo nem uma conta comercial.

| Situação exercitada | Evidência do teste |
|---|---|
| Primeira configuração e duas tarefas consecutivas | Aplicação em `form.js`, preservação do histórico Git e ausência de inferência do modelo do host nesses fluxos Maestro |
| Revisar e desfazer | Navegação pelo diff, aprovação, restauração do arquivo byte a byte |
| Fazer pergunta e prosseguir | Duas chamadas de planejamento sem editar o projeto |
| Pedir ajuste ou decidir depois | Novo arquivo com autorização, resultado pendente recuperável após uma pergunta |
| Falha de testes ou de conta | Correção seguida de aprovação ou seleção explícita de outra conta simulada |
| Esc e fechamento no meio da execução | Encerramento do executor da fixture, consulta possível depois do cancelamento |
| Hub, modo nativo, modelo próprio e modelo ausente | Identificação dos dois agentes, controle de inferência e mensagem de orientação quando ausente |

Durante a correção, a tela mostrou o limite “até 3 tentativas, 6 chamadas”. Durante a execução, exibiu plano, edição e testes com estado textual, marcações e tempo da etapa. A opção “Aplicar mesmo assim” coexistiu com a recomendação de corrigir. A possibilidade técnica de ignorar uma falha precisa ficar explícita no posicionamento comercial.
