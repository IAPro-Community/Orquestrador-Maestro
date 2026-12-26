# 07 · Arquitetura auditada

**Decisão recomendada** — Manter um núcleo local modular. Concentrar investimento na transição entre processo encerrado, resultado verificado e mudança aceita. A implementação oferece caminhos distintos para esses eventos. A interface precisa preservar essa distinção.

[Diagramas de contexto e sequências](diagrams/asis.md) · [Evidências EVD-E01 a E08](evidence/engenharia.md) · [Arquitetura proposta](16-target-architecture.md)

## Fronteiras reais

| Área | Evidência na árvore local | Responsabilidade e dependências |
|---|---|---|
| Distribuição e protocolo | `package.json`, `bin/orquestrador-maestro.js:435–573`, `scripts/managed-files.js`, `orquestrador/lib/tool-registry.js` | Instala arquivos e perfis no escopo do usuário. Uma ferramenta pode usar regras e skills sem manter o runtime ativo. Backup de instalação e histórico de tarefas são dados diferentes. |
| Composição de serviços | `cli/shared-context.js:186–197`, `runtime/application/maestro-application.js:289–309` | A CLI inicializa a aplicação, inspeciona o projeto e acrescenta atenção e persistência de grafos. Iniciar a classe diretamente pode produzir uma composição diferente. |
| Contexto e memória | `orquestrador/bin/context-brief.js`, `memory.js`, `runtime/bridge/memory-contract.js` e `memory-write.js` | Estado humano em DEV, registro episódico e projeções com escopo. Mudanças de ferramenta não transferem automaticamente permissões ou sessão do provider. |
| Roteamento | `runtime/planner/intent-router.js`, `skill-router-v3.js` e `site/src/lib/intent-router.mjs` | O portal reproduz o roteador v2. A paridade desse simulador não comprova comportamento de v3, execução ou uso real pelo agente. |
| Execução direta | `runtime/application/maestro-application.js:461–642,774–1336` | Cria e prepara Run, chama adaptador, processa verificação, orçamento, governança e prova. Os adaptadores encapsulam os CLIs externos. |
| Execução durável | `runtime/runs/{executable-submission,submission-worker,submission-supervisor,reconciliation}.js` | Admissão, reserva temporária, controle de posse, despacho em ordem topológica, cancelamento e quarentena. Submissão persistida não implica worker disponível. |
| Resolução | `runtime/resolution/evidence/proof-bundle.js`, `runtime/runs/{task-outcome-resolution,goal-loop-driver,goal-loop-policy}.js` | Agrega provas por tarefa e missão. A evolução local incorpora correção limitada, sujeita a política. Verificar o objetivo continua sendo uma decisão distinta da saída do processo. |
| Sessão experimental | `bin/maestro-cli.js`, `cli/extensions/omp`, `runtime/interaction/{task-session,result-lifecycle,apply-result}.js` | OMP oferece interação. Maestro controla perfil, execução, resultado pendente, diff e aplicação. Sem host compatível há sessão clássica. |
| Integração | `runtime/bridge/bridge.js:50–103` e `stdio-server.js:5–62` | JSON-RPC v1 por linhas via stdio. Negociação de capacidades, limite padrão de 1.048.576 caracteres por quadro e 32 requisições pendentes. O transporte fecha ao exceder limites. Após desconexão consultar estado antes de repetir uma escrita. |
| Observação | `runtime/application/maestro-application.js:1560–1577`, `runtime/telemetry`, `cli/commands/ops.js` | Eventos persistidos e efêmeros, projeções de uso e telemetria remota opcional são canais distintos. Observar um evento não substitui ler o desfecho salvo. |
| Entrega web e avaliação | `site/scripts/generate-content.mjs`, `.github/workflows/pages.yml`, `benchmark-harness/src` | Site estático derivado de documentos e manifestos. O benchmark possui ciclo próprio e critérios de validade. Não foi identificado banco remoto obrigatório no fluxo principal. |

## Estado e isolamento

O arquivo `runtime/runs.json` é relativo à raiz de estado do projeto selecionada por `runtime/config/maestro-paths.js`. A resolução procura o diretório canônico e admite o legado. O escopo do usuário pode ser compartilhado entre perfis Nexus. O escopo do projeto depende da raiz efetiva. Um worktree separa arquivos, mas o processo herda capacidades da conta local e depende do contrato de sandbox do provider.

**FND-E02 · Custo do histórico.** O armazenamento usa fila de mutações por processo e lock entre processos. Relê a geração em disco, valida o estado e publica um arquivo temporário sincronizado por rename, com sincronização do diretório quando suportada. Leituras também recarregam o arquivo. A filtragem e a paginação vêm depois da leitura. Um histórico maior, portanto, amplia o volume de trabalho mesmo numa página curta. Não há comprovação de lentidão percebida pelo usuário nesta observação.

Preservar o formato enquanto se mede a mesma operação com históricos pequenos, médios e grandes, um e dois clientes, em disco local. Registrar bytes, tempos de leitura, validação, espera por lock, escrita e recuperação. Se a espera dominar, experimentar agrupar gravações que já pertençam à mesma transação lógica. Comparar outra persistência só com orçamento de latência definido e teste de restauração. Uma migração antecipada exigiria paridade de ordenação, backup, escritor único durante a troca e retorno ao arquivo anterior.

**FND-E06 · Falha parcial.** A quarentena limita repetição pelo Maestro. O [ensaio real em Linux](../product/REAL_PROVIDER_CERTIFICATION.md) registra que o provider pode sobreviver à morte do worker. O controle do ciclo de vida do processo externo precisa ser demonstrado antes de ampliar autonomia. O modo supervisionado tem evidência de ensaios curtos, sem homologação de uma noite.

## Limites e custo de mudança

- **Coesão** · EVD-E01 mostra que a execução central combina regras e efeitos. Extrair primeiro a decisão final pura e comparar as saídas antes de mover I/O. Esforço médio, risco alto se a ordem de eventos ou a contabilidade mudar.
- **Acoplamento** · EVD-E03 identifica um ciclo de imports tardios. Uma função compartilhada de renderização e edição de hooks é suficiente para removê-lo. Esforço pequeno a médio, condicionado à paridade de instalação.
- **Compatibilidade** · A sessão e o launcher são adições posteriores à versão publicada. A tag contém somente o binário tradicional no manifesto. Conferir por `git diff v1.3.1 HEAD -- package.json runtime/runs runtime/interaction`. Homologar cada par de superfície e provider, preservando a alternativa clássica.
- **Escala e operação** · Um daemon permanente acrescentaria disponibilidade, credenciais, atualização e observabilidade de outro processo. A necessidade de coordenação entre máquinas permanece sem validação. Manter stdio, sem ampliar sua fronteira de confiança. O [ADR do ecossistema](../adr/ADR-2026-11-01-maestro-ecosystem-authority.md) também exige um responsável por execução.

As medições, testes de paridade e critérios de extração estão em [Qualidade de código](08-code-quality-audit.md). As restrições sobre autorização e efeitos externos estão em [Segurança e operação](09-security-audit.md).
