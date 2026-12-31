# 15 — Scorecard de produto

Corte em 24/12/2026. A referência é o produto acessível na 1.3.1 e a capacidade do projeto de mantê-lo. Sinais da próxima entrega aparecem como ressalvas explícitas. Não se premiou o binário experimental como entrega publicada. Escala de 0 a 2 crítico, 3 a 4 insuficiente, 5 a 6 funcional com limitações, 7 a 8 consistente e competitivo, 9 a 10 excelente com evidências. As notas são avaliações justificadas. Não calcular média com dados ausentes.

| Dimensão | Nota | Confiança | Evidência e limite | Para avançar um nível ou obter primeira nota |
|---|---:|---|---|---|
| Relevância do problema | N/A | Baixa | [HYP-M01](02-problem-discovery.md). Interrupção plausível, frequência e dano desconhecidos | EXP-01 com episódios independentes e consequências observadas |
| Proposta de valor | 5 | Média | [Posicionamento](04-product-strategy.md). Verificação é concreta, benefício da camada extra incerto | Um iniciante explica a vantagem e decide corretamente em EXP-03 |
| Diferenciação | 4 | Média | [Matriz](03-market-research.md). Sobreposição com workflow nativo e Nexus, sem comparação de retomada | EXP-02 mostra vantagem repetida em um segmento |
| Estratégia | 4 | Média | [História](01-project-history.md). Roadmap e estágio das issues divergem, múltiplas frentes | Publicar critério de corte e concentrar uma entrega em um problema validado |
| Experiência | 4 | Média | [EVD-B02](evidence/baseline.md). Fluxo comum opera, retorno falha em fixture | Primeiro uso, atualização e restauração sem ajuda em instalação limpa |
| Design | 5 | Média | [Portal](evidence/ux-web.md). Seleção e contraste falham, sem teste com leitor de tela | Detalhe alcançável por teclado em tela estreita e contraste corrigido |
| Completude funcional | 5 | Média | [Mapa](05-feature-inventory.md). Muitas etapas existem, ciclo de recuperação incompleto | Uma tarefa atravessa duas sessões e uma reversão íntegra |
| Arquitetura | 6 | Média | [AS-IS](07-architecture-audit.md). Separação de canais e contratos, executor concentrado | Comparar decisão independente dos efeitos e provar uma posse por execução |
| Código | 5 | Média | [Métricas](08-code-quality-audit.md). Complexidade concentrada, medidas estáticas aproximadas | Extrair decisão coberta sem divergência e eliminar ciclo confirmado |
| Testabilidade | 7 | Média | [Suítes](10-testing-audit.md). Fixtures extensas, lacuna na restauração completa | Capturar regressão em teste de ida e volta e transição entre ferramentas |
| Segurança | 5 | Média | [Controles](09-security-audit.md). Há limites e riscos de consentimento, sem certificação independente | Consentimento estrito e validação contextual das dependências do site |
| Performance | N/A | Baixa | [Medições](11-performance-costs.md) sob carga, sem orçamento de usuário | Repetir em host dedicado com distribuição real de tamanho e aceitabilidade |
| Manutenibilidade | 4 | Média | [Executor](08-code-quality-audit.md), múltiplos SO e contratos. Esforço de suporte desconhecido | Outro mantenedor completa EXP-06 e reproduz diagnóstico |
| Operação | 3 | Alta no caso Linux | [Rollback](evidence/rollback.md) recusou backup. Não extrapolar a outros SO | Restauração real com preservação de customizações e validação posterior |
| Sustentabilidade | N/A | Baixa | [Custos](11-performance-costs.md). Ausência de orçamento, receita e horas de suporte | Comparar esforço real de manutenção e contribuição com uso recorrente |
| Potencial de adoção | N/A | Baixa | [Jornadas](06-ux-ui-audit.md). Não há coortes confiáveis | Medir ativação, retorno voluntário e abandono sem mediação do criador |

As notas de operação e UX refletem o mesmo incidente sob critérios distintos. Um ranking por média contaria duas vezes o defeito e ainda esconderia a ausência de dados de mercado. [Experimentos](19-validation-strategy.md) determinam quando revisar.
