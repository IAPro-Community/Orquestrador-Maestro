# 2. Pedir e aplicar

Não há comandos para decorar: escreva em português, como em uma conversa.

| Você escreve | O Maestro |
| --- | --- |
| `corrija o texto do botão em @view.html` | Altera o arquivo. Citar com `@` é opcional e deixa tarefas pequenas mais rápidas |
| `crie um módulo para formatar datas` | Cria arquivos novos |
| `adicione testes para o cadastro` | Altera testes. Só faz isso quando você pede, e mostra o plano antes |
| `onde essa função é usada?` | Responde e não altera nada |
| `agora mostre o erro em vermelho` | Continua do pedido anterior |

**Aplicar** leva a alteração para o seu projeto como mudança local. Nada é commitado: revise e faça o commit quando quiser.

**Pedir ajuste** guarda o resultado. Escreva o que falta e ele continua dali; o projeto só recebe a versão final.

**Descartar** apaga o resultado. **Esc** deixa para decidir depois: o resultado fica em `/maestro` → *Resultado pendente*, e o próximo pedido continua dele.

**Desfazer:** `/maestro` → *Desfazer última alteração aplicada*, e confirme na lista de arquivos. Vale para a última aplicação feita nesta conversa; edições suas em outros pontos do arquivo são mantidas. Se o registro de reversão não puder ser gravado, a aplicação avisa que a reversão automática está indisponível e pede inspeção manual.

## O que a aprovação protege

- O modo Maestro usa uma cópia com edições locais e arquivos novos visíveis ao Git. A cópia omite links e caminhos conhecidos de credenciais. O histórico Git continua compartilhado com a worktree. Evite segredos em código, pedidos e testes.
- O Maestro cria registros operacionais em `.orquestrador/`, pode acrescentar essa pasta ao arquivo de exclusões local do Git e usa branches temporárias. **Aplicar** é a decisão que leva o diff aos arquivos de trabalho. A branch do usuário e o índice permanecem separados dos commits temporários.
- O modo supervisionado restringe as edições aos caminhos do plano. Testes exigem um pedido explícito de criação ou alteração. Quando os próprios testes mudam, confira também um exemplo independente.
- Troca de branch, novo commit, mudanças sobrepostas e diferenças entre o resultado visto e o aplicado bloqueiam a operação. Se o diff for muito grande, binário ou fora de UTF-8, peça uma alteração menor. Testes com falha bloqueiam a aplicação. Sem scripts reconhecidos, o resultado fica **sem verificação automática**.
- O Maestro detecta os scripts npm `test`, `tests`, `lint`, `typecheck` e `build`. Ele pode parar se uma dependência ignorada pelo Git estiver ausente da cópia. As verificações executam código do projeto. No Linux com isolamento disponível elas rodam com escrita restrita e sem rede. Pastas com credenciais, como `.ssh`, `.aws` e as dos clientes de IA, ficam ocultas para elas. Sem isolamento, os scripts usam as suas permissões. Confira `maestro-cli doctor` e abra apenas projetos de confiança.
- Os controles do assistente dependem do adaptador. Uma worktree por si só não impede que um processo leia arquivos da máquina ou acesse serviços externos. No modo **Nativo do OMP** os comandos e as permissões pertencem ao OMP.

Em pedidos de maior risco, com mais de cinco arquivos, alterações em testes ou vários passos, o modo Maestro mostra o plano antes de executar. Isso vale também para todo pedido que rode scripts do projeto em um sistema sem isolamento, como Windows e macOS: confirme o plano antes que o código novo seja executado. [Orquestrar](6-orquestrar.md) pede aprovação em todos os planos e replanejamentos.

A sessão não oferece remoções, renomeações ou alterações nas dependências e configurações de verificação protegidas. Consulte [o controle de escopo](../../runtime/interaction/session-scope.js) e [as verificações de integridade](../../runtime/verification/input-integrity.js).
