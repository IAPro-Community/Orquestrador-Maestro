# ADR 0069 — Cliente interativo opcional em uma cópia independente

**Estado** · Implementado como piloto em Linux. A publicação e a promoção para modo padrão continuam separadas.

## Contexto

O usuário pode querer os recursos do seu assistente, um plano entre modelos ou uma decisão explícita antes de aplicar o diff. A [direção de orquestração](ADR_0068_HARNESS_ORCHESTRATOR.md) permite preservar o investimento dos clientes em edição e conversa. Um terminal de terceiros não assegura o mesmo recibo estruturado por etapa que os [adaptadores](../../runtime/providers/model-lock.js).

## Decisão

- Preservar os pontos de entrada existentes. O [comando chat](../../cli/commands/chat.js) é opcional, com seleção explícita e sem um cliente obrigatório. [Orquestrar](../maestro-cli/6-orquestrar.md) mantém a coordenação supervisionada, os limites e a confirmação de modelo.
- Em [chat-workspace](../../runtime/interaction/chat-workspace.js), criar um repositório independente por projeto e conversa, sem compartilhar referências, índice, remotos ou histórico. Em [chat-host](../../runtime/interaction/chat-host.js), abrir a interface em um processo [bubblewrap](https://github.com/containers/bubblewrap) com checkout mascarado, metadados Git em leitura, escrita na cópia e camada temporária para os diretórios pessoais. O teste de capacidade bloqueia a abertura quando o isolamento necessário falha.
- Comparar o diff visto pelo usuário com a proposta ao verificar e aplicar. Reutilizar o [controle de colisões e desfazer](../../runtime/interaction/apply-result.js). A cópia não confere permissão para editar o checkout original. A revisão não dispara modelos.
- Manter os projetos como código de confiança. A rede e a leitura local do cliente permitem autenticação e acesso a outras ferramentas. Serviços externos, sockets e credenciais em arquivos arbitrários continuam fora da promessa de isolamento. Um script de projeto também pode realizar leitura local. O piloto não é um serviço para executar código não confiável.

## Alternativas e revisão

Forçar o Claude Code exigiria uma ferramenta adicional para quem já usa outro cliente e concentraria o risco comercial. Recriar editores, históricos e terminais no Maestro aumentaria a manutenção. Uma integração futura pelo [App Server do Codex](https://developers.openai.com/codex/app-server/) pode fornecer eventos mais ricos para esse cliente. Avaliar esse custo somente se os testes de adoção mostrarem que sair do cliente para revisar reduz a taxa de conclusão.

O piloto sacrifica compatibilidade com outros sistemas, acesso ao histórico Git e persistência dos ajustes internos do cliente. Medir propostas aplicadas que passam num aceite independente, conflitos, tempo, abandonos e uso por modelo quando observável. A reversão consiste em continuar nos modos anteriores e revisar ou descartar as cópias abertas. Não há migração da configuração do Codex, do OMP ou de credenciais. Exercitar [a suíte de chat](../../tests/cli-chat.test.js) com `MAESTRO_CHAT_E2E=1` em Linux antes de ampliar a disponibilidade.
