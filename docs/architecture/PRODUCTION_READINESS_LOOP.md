# Production Readiness Loop: arquitetura e contratos

Decisões: [ADR-0071](ADR_0071_PRODUCTION_READINESS_LOOP.md). Uso: [guia](../maestro-cli/8-prontidao-para-producao.md).

## Componentes

| Arquivo | Responsabilidade | O que reutiliza |
| --- | --- | --- |
| `cli/commands/readiness.js` | Autorização, perguntas, relatório | terminal e perfis do `orchestrate` |
| `runtime/production-readiness/config.js` | Contrato da configuração e política de modelos | deny-policy |
| `profiles.js` | Gates, papéis e perfis de projeto | — |
| `gates.js` | Provas de um commit | `VerificationEngine`, sandbox das sessões |
| `audit.js` | Perguntas somente leitura e leitura estrita das respostas | sanitização de diagnósticos |
| `verdict.js` | Única regra que produz `GO` | — |
| `mission.js` | Registro retomável | Missão, eventos e evidências do RunStore |
| `loop.js` | Próximo item e parada | `runMode`, `executeTaskSession`, `session-base`, fila de atenção |

## Ciclo

```text
DISCOVERING → VERIFYING → AUDITING ─┐
                                    ▼
      ┌──────────────────────── PLANNING
      │                             ▼
      │   RESEARCHING ⇄ IMPLEMENTING/IMPROVING → VERIFYING   (um item por vez)
      │                             ▼
      │                         REVIEWING
      │                             ▼
      └── ainda há trabalho ── veredito ── PRODUCTION_READY, BLOCKED ou PAUSED
```

- **Item aceito** quando a sessão passa nos testes e no revisor da tarefa e nenhum gate que passava falha. Só então a
  cópia da missão avança.
- **Item descartado** quando quebra um gate. O registro guarda o código da falha e o objetivo do plano, e os dois vão para
  a tentativa seguinte.
- **Teste de regressão novo** é executado também no código anterior. Se passar, o relatório avisa que ele não prova a
  correção.
- **Progresso** é a tupla (gates obrigatórios reprovados, achados bloqueantes, itens abertos). Sem melhora em
  `maxRoundsWithoutProgress` rodadas, a missão para.
- **Item contestado** é aquele em que o planejador não achou o que mudar, em geral porque outra correção já o resolveu.
  Quem decide é o revisor: confirma, reabre ou descarta. Um gate só fecha pelo próprio comando.
- **Reserva de revisão.** Depois do primeiro item da rodada, o ciclo para de corrigir quando as chamadas restantes só
  bastam para revisar. Correção sem revisão não vale como prova.
- **Rodada interrompida** por pausa continua com o mesmo número. Só rodadas encerradas gastam `maxRounds`.
- **Conta indisponível por um momento** é tentada de novo após 5, 20 e 60 segundos. Falta de cota, de login ou de modelo
  passa direto para o próximo perfil.
- **Revisor independente de quem editou.** Os modelos que editaram o resultado ficam registrados e não fazem a revisão
  final, nem quando um perfil reserva os traz como revisores. Sem outro revisor, a missão para com
  `INDEPENDENT_REVIEW_UNAVAILABLE`.
- **Atestado** vale para o commit e para a exigência (gate, título e ambiente) que a pessoa confirmou. Se um dos dois
  mudar, a missão pede de novo.
- **Custo, tokens e tempo** são conferidos antes de cada chamada, também no meio de uma correção. O custo só é conhecido
  depois que a chamada termina, então a última pode passar do limite.
- **Cópia editada por uma pessoa** não é limpa. A retomada para e o resultado continua em `orchestrate --review`. Se o
  processo foi morto e a cópia tem arquivos não registrados, ela fica como está e a missão segue em outra cópia do mesmo
  commit.
- **Gates medem o commit.** As conferências do Maestro leem os arquivos antes de qualquer comando. Os comandos
  rodam um por vez, e a cópia volta ao commit entre eles: um gate que dependa do build precisa fazer o build.
- **Segredo em arquivo de credencial versionado**, como `.env`, também reprova. Esses arquivos não chegam à cópia nem aos
  agentes, então a conferência os lê no projeto, e só uma pessoa pode resolver.
- **Item sem solução** volta ao revisor quando a missão recomeça de outra versão do projeto, porque uma pessoa pode tê-lo
  corrigido por fora.
- **Projeto que mudou antes da primeira correção** é examinado de novo na retomada. Com correções prontas, a missão para
  até alguém decidir sobre elas.
- **Auditoria refeita** na retomada quando mudam perfil, objetivo, jornadas, regras de negócio ou severidades.
- **Achado repetido** com severidade maior atualiza o item e volta a bloquear, exceto se uma pessoa aceitou o risco.
- **Recusar um plano não aceita o defeito**: o item continua bloqueando. Aceitar a limitação exige resposta explícita com
  motivo (`DECISION` resolvida com `reject` e nota), não vale para gates e limita o veredito a `GO_CONDITIONAL`, com
  `RISK_ACCEPTED:<item>` entre os motivos.
- **Decisões de uma pessoa** seguem para a correção e a revisão dos outros itens, para o mesmo assunto não voltar com
  outro título. As limitações aceitas têm espaço reservado no pedido, e respostas iguais entram uma vez só. Cada
  pedido de revisão leva até quatro itens, para que nenhum fique cortado.

## Papéis

Os papéis são perguntas feitas a um agente, não processos. Os do perfil são divididos em até duas chamadas de auditoria.
Planejador, executor e revisor vêm do roteamento normal do `orchestrate`. O revisor nunca é o modelo que editou.

## Contrato para consumidores

`missions.get` devolve a missão. Em `metadata.readiness`:

| Campo | Conteúdo |
| --- | --- |
| `skill`, `schemaVersion` | `production-readiness-loop`, `1` |
| `phase`, `reason`, `nextAction` | estado atual e por que parou |
| `verdict` | `{ verdict, head, reasons }` com `GO`, `GO_CONDITIONAL` ou `NO_GO` |
| `gates` | por id: `status` (`passed`, `failed`, `unproven`, `attested`), `head`, `evidence`, `detail` |
| `items` | pendências e correções, com tentativas |
| `rounds`, `usage`, `decisions` | histórico, consumo e decisões |

Um consumidor deve comparar `verdict.head` com o commit que pretende usar. Campos novos podem aparecer; os existentes só
mudam com outro `schemaVersion`. `proof.mission` resume Runs e não é o veredito desta skill.

## Segurança

- **Instruções maliciosas.** Conteúdo do projeto e respostas de agentes entram nos pedidos como dados. Uma resposta só é
  lida em linhas com formato fixo e não consegue aprovar gate, mudar configuração nem ampliar permissões.
- **Gates protegidos.** A configuração é lida da pasta do usuário antes de qualquer chamada e fixada por resumo. Arquivos
  citados pelos comandos de gate, scripts, testes existentes e `package.json` não podem ser editados pela missão.
- **Execução.** Comandos rodam na cópia, isolados e sem rede quando há `bubblewrap`.
- **Concorrência.** Uma missão por projeto, pela mesma trava das sessões. Um item por vez.
- **Credenciais.** Continuam com o harness e o Nexus. O registro guarda nomes de modelo e textos sanitizados.
- **Autorização.** Vale para uma missão e seus limites. Não inclui aplicar, commit no branch do usuário, push ou publicação.

## Compatibilidade

| Consumidor | Situação |
| --- | --- |
| CLI `orchestrate` | Opções novas; nada muda sem `--skill` |
| Goals e Autopilot | A CLI não tem comando `goal`. A correção limitada por item é a mesma do modo Goal. A skill `autopilot` continua para construir a partir de uma ideia |
| Nexus | Contas, saldo e troca de conta entre itens vêm da integração atual (`claude:balance`). Nada foi reimplementado |
| Bridge e SDKs que o usam | Leitura por `missions.*`; enum de status e métodos inalterados |
| MCP | `maestro_skill` entrega a skill. Não há ferramenta que inicie missões, porque a autorização exige uma pessoa |
| Claude Code, Codex, Antigravity, OpenCode | Mesmos papéis e restrições do `orchestrate`. OpenCode só executa |
| IAPro-SDK | Não há código nem contrato dele neste repositório. Nenhuma integração foi testada |
| Windows e macOS | Sem `bubblewrap`, exige aceitar o risco na configuração |

## Homologação com modelos reais

Feita em 2027-01-01 no projeto de demonstração `tests/fixtures/readiness-demo`, uma loja pequena com defeitos plantados e
testes que passam. Claude Sonnet 5.6 planejou, auditou e revisou; Claude Haiku 5.5 editou.

| Medida | Resultado |
| --- | --- |
| Veredito final | `GO_CONDITIONAL`: seis de sete gates com prova, rollback sem prova e dois riscos aceitos |
| Consumo | 73 chamadas, 60 minutos, US$ 3,57 informados pelo harness, 8 rodadas |
| Itens | 24: 20 resolvidos, 2 riscos aceitos, 1 descartado pelo revisor, 1 só registrado |
| Defeito que os testes não mostravam | Frete grátis calculado antes do desconto, achado pela auditoria e corrigido com teste |

O que esse resultado não prova:

- A missão não foi contínua. Ela parou várias vezes, os limites foram ampliados durante o teste e a skill foi corrigida
  entre as retomadas. O consumo inclui esse retrabalho e não serve como estimativa.
- As respostas de negócio e a aceitação dos riscos foram dadas por quem conduziu o teste, com dados fictícios.
- Foi um projeto só, pequeno e em Node.js, com um único provedor. Projetos grandes e outros provedores não foram medidos.

Os cenários de interrupção, cota, orçamento, estagnação e decisão humana são cobertos por testes com provedor roteirizado,
em `tests/production-readiness-e2e.test.js`.

## Limitações conhecidas

1. A auditoria é de modelo e pode errar. Um falso positivo bloqueante custa uma correção ou um descarte pelo revisor.
2. O revisor pode descartar um achado verdadeiro. O descarte e o motivo ficam no relatório.
3. Agentes não acessam a internet; pesquisa externa entra por `references`.
4. Mudanças em dependências, configuração de build e testes existentes ficam para uma pessoa.
5. Não há execução paralela de correções.
6. Validação visual depende de um comando do projeto, como Playwright. Não há modelo de visão no ciclo.
7. A deduplicação de achados depende de o modelo seguir o pedido de não repetir. Dois achados com títulos diferentes sobre
   o mesmo problema ainda podem custar uma chamada cada.
8. Sem `journeys` e `businessRules` claros, a auditoria tende a apontar funcionalidade ausente como defeito.
9. O diff acumulado precisa caber no limite de aplicação. Em projetos grandes, divida por objetivo.

## Evolução proposta

1. Passar capturas de tela como evidência a um revisor com visão, quando o contrato do harness permitir anexos.
2. Consultar fontes externas por uma ferramenta dedicada e somente leitura.
3. Iniciar missões pelo bridge com um comprovante de autorização assinado, como na admissão durável.
4. Corrigir em paralelo itens que não compartilham arquivos.
5. Ajustar limites padrão com dados de missões reais.
