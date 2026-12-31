# 14 — Pré-mortem

**Cenário hipotético.** O projeto perdeu os mantenedores e a maioria das pessoas que o experimentou voltou aos agentes nativos. O portal ainda apresenta dezenas de capacidades. Ninguém sabe quantos projetos voltaram após uma primeira tarefa.

| Como isso poderia acontecer | Indício ou hipótese | Sinal que mudaria a decisão | Prevenção e teste |
|---|---|---|---|
| A troca de IA é rara e um bom PR resolve o resto | HYP-M01, [alternativas](03-market-research.md) | Nenhum episódio recente com dano material | EXP-01, parar de financiar retomada generalista |
| A ferramenta assume controle cedo demais | EVD-B02, [instalação](evidence/baseline.md) | Pessoas recusam alterações no home antes de avaliar benefício | EXP-03, demonstrar com projeto temporário |
| Um relatório elegante reproduz informação vencida | FND-U02, FND-E06 | Revisor aceita a revisão errada | EXP-02, inserir mudança depois do teste e exigir revalidação |
| O próprio onboarding infla a complexidade | [FND-B03](evidence/roteamento.md) | Rota muda após gerar documentação | INIT-04, preservar sinais de mudanças humanas |
| IA nativa copia o resumo ou oferece um protocolo comum | HYP-M02 | Igual precisão com menos etapas no caminho nativo | Repetir comparação após atualizações e substituir componente próprio quando perder |
| OMP e Nexus disputam o mesmo fluxo | FND-M03 | Estados ou cancelamentos conflitantes | Testar um dono por execução e indisponibilidade de cada cliente |
| Correções automáticas queimam orçamento sem entregar | [Ensaios limitados](../product/REAL_PROVIDER_CERTIFICATION.md) | Processo sem proprietário, custo ignorado ou efeito incerto | Interromper expansão, INIT-01 e EXP-05 |
| Um mantenedor sustenta dezenas de combinações | [FND-E01](08-code-quality-audit.md) e HYP-M04 | Outro colaborador não consegue reproduzir, corrigir e recuperar um caso | EXP-06 e suporte por capacidade com responsável |
| O relatório portátil vira vazamento ou uma segunda memória divergente | Risco da própria proposta B | Informação privada no resumo ou estado diferente em dois clientes | Projeção mínima local, prévia e teste de escopo, sem exportação automática |

## A crítica mais forte à proposta nova

A hipótese de retomada pode ser apenas a parte mais demonstrável do código. Um projeto com uma IA, testes rápidos e CI boa possivelmente obtém mais valor corrigindo os testes. E um projeto sem testes não ganha prova por instalar um orquestrador. Mesmo com observações positivas, procurar viés de seleção de usuários avançados, efeito de novidade da TUI e ajuda do fundador durante o piloto.

A resposta aceitável é reduzir a oferta a uma camada de integração se o resumo manual empatar. Se nenhuma alternativa alterar uma decisão importante de forma recorrente, manter apenas correções de compatibilidade e reavaliar o investimento. Ver [anti-pitch](21-anti-pitch.md).
