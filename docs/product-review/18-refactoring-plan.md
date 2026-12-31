# 18 — Ordem segura de refatoração

Referências [auditoria de código](08-code-quality-audit.md), [recuperação](evidence/rollback.md), [contratos](10-testing-audit.md) e [arquitetura alvo](16-target-architecture.md). Cada linha é uma entrega reversível. Estimar novamente após caracterização.

| Ordem e ficha | Arquivos e fronteira | Mudança, alternativa descartada e custo | Teste de saída e reversão |
|---|---|---|---|
| R0 · INIT-00 | Geradores de relatório de native skills e readNativeRollbackPlan no binário | Garantir uma operação inequívoca por destino. Manter recusa de inconsistências, sem aceitar arbitrariamente a última entrada. M, risco alto | Repetir ciclo integral e comparação de conteúdo. Guardar backup original e impedir escrita quando não conciliável. |
| R1 · INIT-04 | runInstall, scripts de instalação e registro de destinos | Calcular plano de efeitos comum à prévia e execução. Evitar segunda lógica de seleção em cada SO. G, alto | Contratos TTY e automação, usuário existente, atalhos e exclusões. Reverter consumidor individual sem remover dados. |
| R2 · INIT-01, 02 | task-outcome-resolution, apply-result, sessão e CLI | Separar fatos sobre término, prova e reversão. Não introduzir novo enum externo. M, médio | Matriz SPEC-02 e comparação de saídas públicas. Voltar a apresentação manual segura. |
| R3 · INIT-08 | executePreparedRun em maestro-application.js | Extrair cálculo de decisão a partir de fatos capturados, depois montagem de evidência. Manter despacho, persistência e ordem dos efeitos no coordenador. G, alto | Registrar chamadas em fixture, verificar cardinalidade e ordem. Reverter uma função de cada vez. |
| R4 · INIT-08 | harness-hook, installer e registry | Mover contrato de seleção para o módulo sem dependência reversa. Evitar contêiner de injeção. P, médio | Importar nas duas ordens, instalar, detectar, remover, conferir política. Reverter importações em conjunto. |
| R5 · INIT-10 | Roteadores v2, v3 e simulador | Compartilhar fixtures de decisão antes de compartilhar código. Não empacotar dependências de Node no browser. M, médio | Paridade v2 e casos de divergência intencional documentados. Reverter corpus e regra separadamente. |
| R6 · INIT-11 | JSON RunStore | Medir antes de otimizar. Adiar migração e unificação de helpers parecidos até provar custo e equivalência. P para estudo, baixo | Ensaiar dados legados e restauração. Somente fixtures, sem migração de usuário. |

## Regra para paridade

Guardar fixtures pequenas de entradas e saídas sanitizadas. Normalizar tempo e IDs efêmeros preservando ligações entre registros. Comparar códigos de saída, mudanças em arquivos humanos, sequência de eventos, evidências, motivo do bloqueio, posse e quantidade de despachos. Para correções, registrar explicitamente a diferença esperada. Uma comparação paralela pode calcular decisões puras a partir dos mesmos fatos, nunca disparar o provider duas vezes. Cada regressão bloqueia a etapa dependente.

Não abrir uma frente para apagar todos os candidatos a código morto. Verificar importações dinâmicas, contratos de empacotamento e consumidores externos, conforme FND-E09. Em dúvida, manter a exportação até existir caminho de descontinuação.
