# Levar um projeto até a produção

`orchestrate --skill production-readiness-loop` examina o projeto, corrige o que encontra e diz, com provas, se ele está
pronto. Você autoriza uma vez e confere o resultado no fim. Nada é aplicado, enviado ou publicado sozinho.

## Antes de começar

- O projeto precisa ser um repositório Git com pelo menos um commit.
- Crie `.orquestrador/production-readiness.json` com as regras de negócio e os comandos que provam cada gate. Há
  [exemplos prontos](../../orquestrador/skills/skill-production-readiness-loop/references/configuracao.md).
- Os gates rodam código do projeto, inclusive código recém-escrito por uma IA. No Linux com `bubblewrap`, rodam isolados e
  sem internet. Sem esse isolamento a missão não começa, a menos que você defina
  `"security": { "allowUnsandboxedChecks": true }`.
- As dependências precisam estar instaladas no projeto. Sem `bubblewrap`, os comandos usam a mesma instalação, e uma
  ferramenta que escreva dentro de um pacote altera o original. Um pacote instalado que dependa de um pacote do próprio repositório
  faz o gate reprovar, porque leria o código original.
- É preciso ter um modelo para revisar que seja diferente do que edita.

## Iniciar

```bash
orquestrador-maestro orchestrate --skill production-readiness-loop
orquestrador-maestro orchestrate --skill production-readiness-loop --profile strong-cheap-reviewer
```

A tela mostra gates, modelos e limites. Responda `sim` para autorizar a missão inteira.

## O que acontece em cada rodada

1. **Gates.** Cada um roda um comando ou uma conferência do Maestro. Reprovado, vira um item a corrigir.
2. **Auditoria.** Na primeira rodada, um modelo que não edita compara o código com as regras declaradas. É assim que
   aparecem defeitos que os testes não mostram.
3. **Correção, um item por vez.** Cada item passa por plano, edição, testes do projeto e revisor.
4. **Nova medição.** Se a correção fizer falhar um gate que passava, ela é descartada e registrada como tentativa que
   não deu certo. A tentativa seguinte compara alternativas antes.
5. **Revisão independente.** Confirma, reabre ou descarta cada item.
   As últimas chamadas do orçamento ficam guardadas para esta etapa.
6. **Decisão.** Encerra ou começa outra rodada.

## Resultado

| Veredito | Quer dizer | Código de saída |
| --- | --- | --- |
| `GO` | Todos os gates obrigatórios têm prova e a revisão não deixou impedimento | 0 |
| `GO_CONDITIONAL` | Nada reprovado, mas falta uma prova que só você pode dar, ou você aceitou um risco | 2 |
| `NO_GO` | Há impedimento, ou a missão parou antes de terminar | 1 |

Uma missão que para antes de terminar sai com 1, mesmo que o último veredito registrado seja melhor.

O relatório fica em `.orquestrador/runtime/<missão>-report.md`. Para conferir e aplicar as correções, use o comando
`orchestrate --review --conversation ...` mostrado no fim.

## Acompanhar e retomar

```bash
orquestrador-maestro orchestrate --skill production-readiness-loop --status
orquestrador-maestro orchestrate --skill production-readiness-loop --status --json
orquestrador-maestro orchestrate --skill production-readiness-loop --mission ID
```

O estado fica no registro do projeto. Dá para retomar depois de fechar o terminal, reiniciar a máquina, acabar a cota ou
trocar de perfil. As chamadas já feitas continuam contando no orçamento. Aumente os limites no arquivo de configuração se
quiser ir além.

## Quando a missão pede você

As perguntas esperam o fim, e o resto do trabalho continua. Ao retomar, elas aparecem juntas:

- um gate sem comando, que você confirma dizendo como conferiu. A confirmação vale só para aquele commit;
- um plano que altera migrações, infraestrutura ou outro caminho de `humanApprovalPaths`;
- uma regra de negócio que o projeto não deixa clara. Aqui você escreve a resposta, e ela vale também para os outros itens
  sobre o mesmo assunto. Para manter uma limitação, responda `aceitar: motivo`. O risco fica no relatório e o resultado
  passa a ser no máximo `GO_CONDITIONAL`.

## Por que parou

| Código | O que fazer |
| --- | --- |
| `READINESS_EXTERNAL_EVIDENCE` | Retome e confirme os gates, ou configure comandos para eles |
| `READINESS_WAITING_HUMAN` | Retome e responda às pendências |
| `READINESS_RISK_ACCEPTED` | Não falta prova. Confira no relatório os riscos que você aceitou e aplique o resultado |
| `READINESS_NOT_READY` | Leia as pendências do relatório; as tentativas permitidas acabaram |
| `READINESS_STAGNATION` | Houve rodadas sem melhora. Corrija o item apontado ou mude a abordagem |
| `CALL_BUDGET_EXHAUSTED`, `ROUND_BUDGET_EXHAUSTED`, `DURATION_BUDGET_EXHAUSTED`, `COST_BUDGET_EXHAUSTED`, `TOKEN_BUDGET_EXHAUSTED` | Confira o que já foi feito e aumente o limite, se valer a pena |
| `READINESS_PROVIDERS_EXHAUSTED` | Espere a cota voltar, retome com outro `--profile` ou configure `fallbackProfiles` |
| `READINESS_PROJECT_CHANGED` | O projeto mudou de commit ou branch e há correções prontas. Descarte o resultado pendente antes de retomar |
| `READINESS_WORKSPACE_CHANGED` | Alguém editou a cópia da missão. Salve essas edições e aplique ou descarte o resultado em `orchestrate --review` antes de retomar |
| `READINESS_ISOLATION_REQUIRED` | Instale `bubblewrap` ou aceite o risco na configuração |
| `INDEPENDENT_REVIEW_UNAVAILABLE` | Escolha um perfil com revisor diferente do executor e dos modelos que já editaram este resultado |

## Limitações

- Os agentes da missão não navegam na internet. Ponha conclusões de pesquisa em `references`.
- A missão não altera `package.json`, scripts de verificação nem testes que já existiam. Um gate que dependa disso fica
  para você.
- A conferência de segredos reconhece formatos conhecidos e não substitui um scanner dedicado.
- Gates isolados não têm internet. Auditoria de dependências e testes em ambientes remotos costumam ser `external`.
- O custo em dólar só conta o que o harness informa. Chamadas e tempo limitam o resto.
- Auditoria por modelo pode deixar passar defeitos. `GO` garante as provas que você pediu, não a ausência de erros.
