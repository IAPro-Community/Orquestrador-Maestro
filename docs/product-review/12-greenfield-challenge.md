# 12 — Se começássemos hoje

**Pergunta de projeto** — como dar a outra pessoa ou IA condições de retomar uma alteração interrompida e decidir se ela já atende ao pedido? A hipótese é que o custo de reconstituir e conferir o trabalho se repete. A [descoberta](02-problem-discovery.md) ainda não mede essa frequência.

Uma tarefa de referência começa com uma validação de formulário parcialmente implementada. A primeira IA rodou um teste e depois mudou um arquivo. A quota acaba. A segunda IA recebe três perguntas do revisor. O que mudou? Aquele teste vale para a versão atual? Qual é a menor ação segura agora? Um produto útil deve evitar a aceitação equivocada mesmo se a segunda IA estiver indisponível.

## Três negócios possíveis

| Escolha | A · Passagem de trabalho | B · Continuidade verificável | C · Coordenação de equipes |
|---|---|---|---|
| Visão | Tornar uma tarefa legível em outro terminal | Permitir decidir com segurança se é preciso refazer, verificar ou aceitar | Coordenar várias tarefas, agentes e aprovações |
| Usuário inicial | Mantenedor solo que alterna sessões | Mantenedor e revisor com Git e testes, em duas ferramentas | Equipe com fila recorrente e política de execução |
| Primeiro minuto ideal | Abrir o repo e ler resumo de Git, objetivo e pendências | Ver um teste vencido, conferir o diff e escolher revalidar | Enviar tarefa delimitada e acompanhar responsável e orçamento |
| Núcleo indispensável | Resumo local legível e copiável, escopo e próxima ação | A mais associação entre critério, revisão, prova, autor da ação e decisão humana | B mais coordenação, cancelamento, limites, auditoria e recuperação |
| Opcional | Instrução específica de host | Executor em cópia, CLI interativa, integração com CI e clientes | Revisão por papéis, fila supervisionada e integração organizacional |
| Excluir | Modelos, worker, catálogo obrigatório, conta | Painel próprio obrigatório, troca automática de provedor e segundo banco sem necessidade | Execução ilimitada e concorrência sem titularidade |
| Construção ideal | Leitura Git, Markdown e processo curto, sem armazenamento central | Biblioteca de decisão local com entrada Git e resultados de verificação, projeções CLI e stdio | Mesmo contrato com coordenação persistente e controle de concorrência demonstrado |
| Distribuição | Exemplo de repositório e comando sem instalação global | CLI npm com demonstração local, adaptadores opcionais | Implantação gerida com integração em clientes existentes |
| Adoção | Compartilhar um resumo no PR | Piloto de retomada com a equipe que revisa o PR | Organização parceira com fila e orçamento reais |
| Sustento hipotético | Comunidade e manutenção mínima | Núcleo aberto, contribuição de integrações e suporte opcional | Contrato de implantação e suporte, dependente de compradores |
| Resultado | Tempo e precisão da reconstrução | Retomadas repetidas com aceite correto | Entregas por equipe sem efeitos repetidos e com custo conhecido |
| Risco dominante | Um bom template já basta | Vincular prova errada ou custar mais do que repetir o teste | Financiar suporte e confiabilidade antes de provar demanda |
| Esforço e retorno | Baixo, aprendizado imediato | Médio, valor por incrementos | Muito alto, benefício tardio e condicionado |

## Escolha condicional

**Testar A primeiro e investir em B só no que superar A.** Em uma tarefa sem verificação disponível, A comunica a lacuna pelo menor custo. B se justifica quando detectar prova vencida muda uma decisão de aceite ou evita trabalho repetido. C pressupõe operação e comprador que ainda não demonstramos. O [mercado](03-market-research.md) oferece alternativas para cada camada.

Sem código, começaria por duas fixtures, um relatório estático e observação de revisores. Sem vantagem sobre Git e CI, pararia ali. Com a base existente, reutilizaria o contexto, o Proof Bundle e o isolamento já presentes. O [plano de transição](13-gap-analysis.md) estima a distância entre ambos. O piloto [EXP-02](19-validation-strategy.md) pode encerrar a aposta em B.
