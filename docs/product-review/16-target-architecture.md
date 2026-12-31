# 16 — Arquitetura alvo para uma decisão de retomada

**DEC-02.** Manter o núcleo local em Node e os contratos públicos. Introduzir uma interpretação comum das evidências já produzidas. A [arquitetura atual](07-architecture-audit.md) permite isso sem serviço adicional. A [alternativa B](12-greenfield-challenge.md) é um destino condicional.

[Diagrama TO-BE](diagrams/tobe.md) · [ADR proposto](decisions/001-continuidade.md) · [Especificações](specs/02-resultado.md)

## Responsabilidades

| Limite | Entrada e saída | Dono e falha esperada |
|---|---|---|
| Preparação | Escopo pedido, alvos detectados e plano de mudanças | Instalador. Falta de escolha não amplia permissão |
| Contexto | Git e estado curado do projeto, mais registros autorizados | Builder atual. Memória ausente produz lacuna explícita |
| Execução opcional | Tarefa aprovada, orçamento e responsável, produz Run e artefatos | Executor existente. Perda do dono põe efeitos incertos em quarentena |
| Avaliação | Critérios, evidências e estado atual do trabalho | Resolution e verificação. Processo concluído sem prova deixa critério pendente |
| Resumo de retomada | Projeção mínima de objetivo, mudanças, provas e limites | Aplicação. Leitura não aprova, não executa e não cria outra memória |
| Apresentação | Uma interpretação compartilhada com detalhes opcionais | CLI, TUI ou Nexus. Ausência de capability mantém cliente em função compatível |

O Git continua sendo referência do conteúdo. Um SHA isolado não identifica alterações não commitadas. Se a evidência não puder ser vinculada ao conteúdo relevante atual, mostrar validade desconhecida. Caminhos, prompts e saída bruta permanecem locais. A decisão humana de aplicar não transforma um critério não testado em aprovado.

## Compatibilidade

1. Demonstrar o resumo por composição manual de relatórios em projeto sintético. Não reservar novo comando ou versão de API antes da validação.
2. Havendo ganho, calcular a projeção em leitura na aplicação e consumi-la primeiro pela saída humana. Congelar saídas JSON existentes em testes. Registros legados continuam legíveis com campos desconhecidos.
3. Expor a clientes somente após teste de necessidade e negociação via initialize. Preservar o [Bridge v1](../architecture/MAESTRO_INTEGRATION_API.md). Um cliente antigo deve continuar lendo o que já entende sem executar fallback.
4. Manter JSON e JSONL. A [medição local](11-performance-costs.md) sustenta avaliar volume e retenção, sem evidência de escala para serviço externo ou migração de banco.

## Custo e alternativa

Uma projeção acrescenta regras de validade que podem divergir do motor. Concentrá-las na avaliação e comparar fixtures de saída entre consumidores. Custo M se os dados já existirem, G se demandar nova captura de prova. Se Git e CI resolverem o caso com menor esforço, adotar apenas links e instruções. O risco da opção alternativa de um painel central é precisar transportar e sincronizar dados que hoje ficam no projeto.
