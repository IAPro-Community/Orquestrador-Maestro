# 6. Orquestrar

> **Ainda não está no npm.** A versão estável (1.3.1) não inclui o comando `maestro-cli`. Para testar, use o clone do repositório como mostra [Começar](1-comecar.md) e defina `CLI` como indicado ali. Os blocos abaixo já usam `node "$CLI"`; no texto, `maestro-cli` é o mesmo comando.

**Orquestrar é opcional e vale por conversa.** Quem trabalha no Codex comum continua usando o Codex como antes. A tela descrita aqui pertence ao Maestro CLI com OMP. Os modos Automático, Só planejar e OMP puro mantêm a preferência anterior. A instalação por si só não ativa o fluxo.

## Experimente sem gastar cota de modelo

1. Abra `/orquestrar` ou **/maestro → Modo → Orquestrar**.
2. Escolha **Simular um pedido sem chamar modelos**. Compare “Ajuste o texto em @form.js” com “Migrar autenticação”. A prévia mostra o nível estimado, os modelos que o Maestro usaria e o motivo. Volte para ajustar ou cancele para sair sem salvar.
3. Deixe o planejador em **Adaptável** ou escolha uma ferramenta e um modelo para cada papel. O revisor começa desligado. Para uma revisão extra, escolha **Por risco** ou **Sempre após editar**. Se usar Nexus, a tela também permite escolher a conta.
4. Escolha **Ativar nesta conversa**. Ao enviar um pedido, confira a sugestão e as contas antes de confirmar. **Ajustar modelos só neste pedido** altera somente essa tentativa e seus replanejamentos. **Usar perfil atual** usa o perfil geral explicitamente para esse pedido.
5. Reabra `/orquestrar` para alterar as escolhas ou **Desativar nesta conversa**. O modo anterior volta. A desativação limpa a seleção, preserva o trabalho pendente e permite revê-lo ao reativar na mesma conversa.

Uma conversa de cadastro pode usar um planejador fixo e revisão obrigatória. Em paralelo, outra conversa pode continuar no Automático com o perfil habitual. O Maestro separa as preferências, os últimos pedidos, o resultado pendente e a ação de desfazer de cada conversa. Os arquivos do projeto e a lista de execuções continuam compartilhados. O projeto aceita uma execução por vez.

## Terminal sem OMP

Na raiz Git de um projeto de confiança, dê um nome à conversa e reutilize-o nos comandos. Os dois primeiros comandos abaixo configuram e simulam, respectivamente. O terceiro pede autorização para começar. O último serve para retomar uma decisão adiada.

```sh
node "$CLI" orchestrate --conversation cadastro --configure
node "$CLI" orchestrate --conversation cadastro --discover "Migrar autenticação"
node "$CLI" orchestrate --conversation cadastro "Migrar autenticação"
node "$CLI" orchestrate --conversation cadastro --review
```

Use de 1 a 64 letras ASCII, números, hífens ou sublinhados no nome. Sem nome, usa-se a conversa padrão do terminal daquele projeto, separada das conversas OMP. Para outro projeto, repita `--project-path ../meu-projeto`. Com os binários desta versão, `orquestrador-maestro orchestrate` é equivalente. A partir deste clone, use `node bin/maestro-cli.js orchestrate`. No terminal a opção **Limpar preferências desta conversa** restaura a escolha automática. O próprio comando solicita orquestração.

## Como funciona a descoberta

`--discover` consulta executáveis, versões, catálogos e o Nexus. Aceita `--json` para integração. Não inicia uma tarefa, chama um modelo de IA ou salva um perfil. Em JSON, confira se `profile` é diferente de `null` e consulte `routing` para o motivo ou `reason` se faltar uma dupla. Uma listagem bem-sucedida não comprova login, cota, custo ou acesso a um modelo.

| Ferramenta | Pode planejar | Pode executar | Pode revisar | Origem dos modelos |
| --- | --- | --- | --- | --- |
| Claude Code | Sim | Sim | Sim | Configuração |
| Codex | Sim | Sim | Sim | Listagem do CLI ou configuração |
| Antigravity (agy) | Sim | Não | Não | Listagem do CLI ou configuração |
| OpenCode 1.x ou 2.x | Não | Sim | Não | Listagem do CLI ou configuração |

### Como o Maestro escolhe

A [inspeção local](../../runtime/interaction/project-brief.js) lista linguagens, frameworks, workspaces, arquivos citados e scripts npm reconhecidos sem executar o projeto. O [classificador](../../runtime/planner/complexity-gate.js) escolhe a complexidade a partir do texto e das menções distintas a `@arquivo`. O planejador lê os arquivos depois da autorização. O [seletor](../../runtime/interaction/orchestrator-discovery.js) filtra ferramentas compatíveis, contas e modelos. Em **Adaptável** (`balanced`), aplica a ordem abaixo ao planejador. Cada linha mostra a preferência entre IDs do catálogo local, sem garantir que existam na sua conta.

| Tipo de pedido | Prioridade | Ordem de tentativa na seleção |
| --- | --- | --- |
| Ajuste pontual ou simples | Mediano, depois forte | Claude Sonnet → GPT Sol → Gemini Neon Medium |
| Pedido comum, complexo ou amplo | Forte, depois mediano | Claude Opus → GPT Astra → Gemini Neon XHigh → Gemini Neon High |

A prioridade **Econômico** usa a primeira linha em todo pedido; **Profundo** usa a segunda. Modelos leves, como Haiku e Luna, nunca são sugeridos para planejar. Se só houver modelos leves, o Maestro avisa e espera você fixar um planejador.

- Três arquivos citados elevam o nível mínimo para comum, oito para complexo e vinte para amplo. Termos de risco podem elevar o nível mesmo com um arquivo.
- O executor automático prioriza Haiku, Luna e DeepSeek Flash pelo OpenCode, nessa ordem, e depois um modelo mediano. Um modelo forte só executa se você o fixar. O histórico de execuções muda a ordem apenas entre modelos da mesma faixa. Ele aplica o plano aprovado na cópia. O mesmo modelo pode ocupar dois papéis com permissões diferentes.
- O revisor opcional por risco entra em tarefas complexas ou amplas e em planos com três ou mais arquivos. A revisão consome uma chamada adicional. Se o diff contiver dados binários, estiver fora de UTF-8 ou ultrapassar 20 mil caracteres, a revisão é bloqueada. Divida o pedido. O Maestro executa as verificações do projeto independentemente da revisão por IA.
- Se nenhum ID preferido estiver disponível, a tela identifica o primeiro compatível e avisa que o desempenho é desconhecido. As regras não medem preços, qualidade ou saldo real. Um modelo fixado manualmente e ausente bloqueia a sugestão até você rever a escolha.
- Escolher outra prioridade libera o planejador fixo. No terminal, `--preference economy`, `--preference balanced` e `--preference deep` valem para um pedido e preservam o executor e o revisor. Para substituir a combinação inteira naquele pedido, use um [perfil](3-modelos-e-contas.md) com `--profile ID` ou `--profile-file arquivo.json`.
- Com o Nexus, a seleção da conversa prevalece sobre a preferência geral. Sem preferência, o Maestro sugere uma conta autenticada elegível, aceitando cota desconhecida se necessário. A confirmação mostra a conta. A listagem de descoberta omite seus nomes. Se faltar uma ferramenta compatível, use `maestro-cli doctor`. Após confirmar, não há troca silenciosa de modelo ou conta.

## Do pedido ao resultado

1. Confira a dupla antes de autorizar o uso da cota. O planejador lê a cópia do projeto. Se o pedido for uma pergunta, pode encerrar com a resposta. Se faltar uma decisão indispensável, pode perguntar até duas vezes. Cada esclarecimento entra nas restrições do plano para sua aprovação e segue para o executor. Responda sem incluir segredos. Uma pergunta repetida ou sem resposta encerra a tentativa.
2. Confira o objetivo, arquivos, restrições, critérios de aceite e verificações. Cada plano precisa da sua aprovação. O executor recebe o plano aprovado por etapa. O Maestro roda as verificações do projeto na cópia. Os limites de edição estão em [Pedir e aplicar](2-pedir-e-aplicar.md).
3. Se o revisor pedir mudanças, a verificação falhar ou o executor confirmado terminar sem alterações ou esquecer uma criação prevista, confira o diagnóstico e decida se autoriza o replanejamento. O planejador recebe o estado da tentativa, o plano anterior, os esclarecimentos e o diagnóstico limitado. A nova proposta preserva critérios e restrições e volta para aprovação. Se o revisor pediu mudanças, a correção precisa de uma nova revisão. Falhas de acesso, modelo, escopo e cancelamento interrompem o ciclo.
4. Confira o diff. Só **Aplicar** muda os arquivos do projeto. No terminal, use `sim` nas autorizações e `aplicar`, `descartar` ou Enter na decisão final. Se adiar, volte com `orchestrate --review`. Essa revisão não chama modelos. Um resultado sem verificação exige revisão humana. Uma tentativa bloqueada nesta modalidade é descartada e não substitui um resultado já pendente.

## Quando o modelo erra

Se o planejador pedir para editar `src/form.js` e esse arquivo não existir, o Maestro procura até quatro caminhos rastreados com o mesmo nome. O planejador tem uma chance de corrigir o plano dentro do limite de chamadas. Só a lista de criações explícitas pode autorizar um arquivo novo.

Se o executor editar `form.js` e esquecer de criar `lib/helper.js`, o Maestro interrompe o passo antes dos testes e identifica a pendência. Ao autorizar o replanejamento, você mantém a alteração na cópia. O novo plano precisa incluir a criação pendente. No fim, você revisa o diff acumulado. A presença de um arquivo e testes aprovados ainda podem deixar requisitos sem cobertura.

## Limites e confiança

- A sessão coordena as ferramentas pelo Maestro. O planejador pode usar o resumo das três tarefas recentes dessa conversa nas últimas 24 horas. O executor vê as instruções aprovadas e os arquivos no estado atual. Cada CLI conserva seu próprio contexto interno. O histórico bruto dos provedores não é compartilhado. O diagnóstico de verificação é filtrado e limitado a 2.000 caracteres. Evite dados sensíveis também na saída de testes.
- A leitura depende dos controles do adaptador. Codex usa sandbox de leitura, Claude restringe ferramentas e AGY bloqueia ferramentas de escrita e de comando. O Maestro verifica alterações na cópia após a etapa. Isso não constitui isolamento do sistema operacional para todos os programas. Scripts do projeto executam código local.
- O ciclo padrão permite até três tentativas e oito chamadas, incluindo esclarecimentos, correção de formato, passos e revisão opcional. Um limite menor no perfil prevalece. Duas falhas equivalentes encerram o ciclo. O limite de duração também interrompe a tentativa em andamento quando expira. Esses limites não representam um teto de gasto em dinheiro.
- Os [testes de sessão](../../tests/session-modes.test.js), de [terminal](../../tests/cli-orchestrate.test.js) e de [interface](../../tests/omp-orchestration.test.js) usam provedores simulados. A economia e a latência precisam ser medidas por tarefa concluída com provedores reais.
