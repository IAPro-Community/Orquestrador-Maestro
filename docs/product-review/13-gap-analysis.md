# 13 — Da implementação atual à direção escolhida

Comparação com [B, testado por meio de A](12-greenfield-challenge.md). O alvo é uma decisão correta sobre uma tarefa interrompida. Mais recursos do que o alvo pede podem representar custo de manutenção.

| Destino | Ativo atual e lacuna | Tratamento e evidência de saída |
|---|---|---|
| Preservar | Instalação multiplataforma, instruções, catálogo, CLI e Bridge | Manter contratos de consumidores e testar saída antiga. [F01–06, F26](05-feature-inventory.md) |
| Reusar integralmente no piloto | Inspeção Git, diferenças, verificação existente e projetos sintéticos | Usar as interfaces atuais para observar o comportamento, sem nova infraestrutura. [AS-IS](07-architecture-audit.md) |
| Reusar parcialmente | Contexto, memória episódica, prova, relatórios e histórico | Projetar objetivo, validade e próximo passo sem copiar o diário privado. Confirmar escopo e frescor por caso. |
| Refatorar | Decisões misturadas à execução e instalação | Caracterizar saídas e efeitos antes de separar, ver [FND-E01 e E03](08-code-quality-audit.md). |
| Redesenhar | Instalação ampla em ambiente vazio, configuração de DEV e palavra Pronto | Resolver consentimento, falso sinal de complexidade e precisão do resultado. [Baseline](evidence/baseline.md) e [UX](06-ux-ui-audit.md) |
| Substituir | Roteiro manual como porta de entrada e prioridades duplicadas | Uma demonstração testável por versão e navegação por objetivo. Manter documentos técnicos acessíveis. |
| Retirar ou congelar | Plugin automático, referências copiáveis indisponíveis, novos modos e autonomia noturna | Remover escolhas implícitas após migração, manter comandos explícitos e preservar estabilidade. |
| Criar | Cenário de retomada voluntária, comparação com CI e resumo verificável | Hipótese HYP-M02, aceitação somente após [experimentos](19-validation-strategy.md). |

## Estratégias de migração

Estimativas relativas para um mantenedor. Curto significa o primeiro incremento isolado, médio exige mais de um contrato coordenado e longo exige paridade entre superfícies antes de substituição. A incerteza cresce nas últimas linhas.

| Estratégia | Esforço e primeiro valor | Risco, impacto e compatibilidade | Manutenção, oportunidade e reversão |
|---|---|---|---|
| 1. Incremental | P–M por entrega, curto | Baixo se estados forem aditivos e migração explícita | Dívida permanece localizada. Libera tempo para pesquisa. Reverter por versão e opção. |
| 2. Estrutural | G, médio | Médio a alto nas 557 linhas do executor. Preservar API com testes de equivalência. | Pode reduzir custo futuro. Adia o piloto se vier primeiro. Voltar ao caminho original por extração. |
| 3. Substituir módulo a módulo | G, médio | Duas implementações aumentam divergência, consumidores precisam de paridade | Só compensa com limite mensurado, por exemplo armazenamento. Leitura paralela reversível, escrita dupla tem alto risco. |
| 4. Reimplementar em parte | G–GG, médio a longo | Revalidar plataforma, permissões e migrações do trecho | Reduz legado específico com custo de duas bases. Retorno depende de formato anterior legível. |
| 5. Reescrever integralmente | GG, longo | Alto em perfis instalados, memória e clientes. Exige nova homologação. | Perde tempo de aprendizado e correções acumuladas. Retorno caro após mudança de dados. |

**DEC-01.** Escolher 1 com extrações seletivas de 2. Admitir 3 quando uma meta observada não puder ser atendida no módulo atual. As opções 4 e 5 não têm justificativa demonstrada. A primeira entrega útil é impedir uma decisão incorreta de instalação ou aceite, independentemente do destino do runtime. Ver [ordem técnica](18-refactoring-plan.md).
