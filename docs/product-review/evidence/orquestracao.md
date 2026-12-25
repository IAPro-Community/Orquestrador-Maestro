# Verificação posterior à auditoria · Orquestrar por conversa

Mudanças locais sobre `cc6f90d`. O [baseline](baseline.md) continua representando a fase inicial. O [guia de uso](../../maestro-cli/6-orquestrar.md) descreve a experiência implementada e os limites da seleção.

| Questão | Prova observada | Limite |
| --- | --- | --- |
| Ao abrir outra conversa, o usuário volta ao modo habitual? | [OMP real](../../../tests/e2e/omp-tui.e2e.test.js) com `/orquestrar`, prévia, ativação, `/new` e menu no Automático. Nenhuma inferência nesse cenário | A retomada por identificador e a separação de pendências também foram exercitadas com [eventos de sessão simulados](../../../tests/omp-orchestration.test.js) |
| O replanejamento é supervisionado? | No terminal real com executores simulados, houve esclarecimento, falha, segunda proposta e novo aceite antes da segunda edição. O projeto só mudou após aplicar | O ensaio não comprova a qualidade de um plano gerado por IA |
| A seleção é explicável e reversível? | [Descoberta](../../../tests/orchestrator-discovery.test.js), [menu](../../../tests/omp-orchestration.test.js) e [CLI](../../../tests/cli-orchestrate.test.js) cobriram preferência, modelo fixado, indisponibilidade, cancelamento e troca por pedido | O ranqueamento usa regras e IDs. Faltam custos e latências medidos nas contas de destino |
| O que permanece compartilhado? | [Ciclo do resultado](../../../runtime/interaction/result-lifecycle.js) mantém a trava do projeto e [desfazer](../../../runtime/interaction/apply-result.js) atua sobre a última aplicação no projeto | Uma conversa não equivale a outro checkout nem fornece uma barreira de segurança entre usuários |

## Reprodução local

Use um ambiente descartável com Git, Node, npm, diretório pessoal temporário e sem credenciais de provedores. O último comando requer tmux e a [instalação isolada de OMP](../../maestro-cli/MAINTAINERS.md) indicada por `MAESTRO_OMP_ISO`. O ensaio usou Node 22.17.0 e OMP 19.8.2. A expansão de chaves abaixo funciona em Bash e Zsh.

```sh
node --test --test-concurrency=3 tests/{cli-orchestrate,omp-*,orchestrator-discovery,session-*,first-run,launcher,cli-interactive-session,interactive-profile-v2,security-contract,cli-help,interaction-safety}.test.js
node --test --test-concurrency=3 tests/{cli-orchestrate,omp-orchestration,omp-screen,orchestrator-discovery,launcher,security-contract}.test.js
node --test tests/{codex-home-parity,codex-model-lock}.test.js
node --test --test-name-pattern='Orchestrate |control: in plain OMP|two requests in a row' tests/e2e/omp-tui.e2e.test.js
```

A primeira rodada passou em 172 testes. Depois de acrescentar um caso para modelo indisponível e ajustar a prévia, a segunda rodada passou em 54 testes, com sobreposição à anterior. Os 19 testes de configuração e identificação de modelo do Codex e as quatro jornadas de terminal também passaram. A interface rodou com serviços simulados. Não houve homologação comercial, medição de economia nem publicação.

## Escopo posterior ao primeiro ensaio

O produto passou a oferecer três entradas opcionais no mesmo pacote. Consulte [como escolher](../../maestro-cli/7-chat.md) e [a decisão sobre o cliente nativo](../../architecture/ADR_0069_NATIVE_CHAT.md). O usuário pode continuar na ferramenta habitual. Uma integração com clientes nativos não exige que todos adotem o mesmo fornecedor.

A [inspeção de projeto](../../../runtime/interaction/project-brief.js) identifica linguagens, caminhos e scripts antes da autorização. [A sessão](../../../runtime/interaction/session-modes.js) exige nova aprovação depois de uma falha ou de um pedido de alteração do revisor. A aprovação do revisor continua subordinada aos testes, à inspeção do diff e à decisão do usuário.

| Critério verificável | Como repetir em um clone descartável |
| --- | --- |
| Nunca aplicar proposta trocada ou incompleta | `node --test tests/interaction-safety.test.js tests/session-review.test.js` |
| Recusar avanço automático após uma decisão humana pendente | `node --test tests/cli-go-approval.test.js` |
| Preservar o projeto e o índice no cliente nativo | Linux com overlay e bubblewrap, `MAESTRO_CHAT_E2E=1 node --test tests/cli-chat.test.js` |
| Verificar a interface do host com duas contas | [Roteiro interativo](../../../scripts/homologate-real-tui.js) com `--account` e `--switch-account`. Requer consentimento explícito para uso de cota e diretórios temporários |
| Interromper junto com o worker POSIX e manter quarentena | [Teste do ciclo de vida](../../../runtime/runs/__tests__/provider-lifetime.test.js) e [teste optativo com provedores](../../../tests/cli-durable-worker-real-provider.test.js) |

Os controles são técnicos. Permanece aberta a hipótese de que o usuário conclui tarefas com menor custo ou menos retrabalho. O [estudo de validação](../19-validation-strategy.md) deve comparar tarefas equivalentes e considerar também falhas, replanejamentos e tempo de revisão humana.
