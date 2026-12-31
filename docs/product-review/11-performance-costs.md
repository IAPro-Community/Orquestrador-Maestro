# 11 — Quanto custa chegar a uma resposta útil?
## EVD-P01 · Processos locais
Linux x86-64, Node 22.17.0, nove processos novos por célula após uma chamada descartada, alternando pacote e cópia de trabalho. Projeto Git vazio e descartável, também usado como home sintético neste microteste. Cache do SO aquecido. Carga concorrente alta, incluindo testes de instalação, com média de carga de um minuto acima de 60 em 16 CPUs visíveis. Dados descritivos, insuficientes para inferir regressão de versão ou latência típica.
| Linha | Comando | Mediana s | Mín–máx s | CPU mediana s | Pico RSS mediano MiB | stdout mediano B |
|---|---|---:|---:|---:|---:|---:|
| npm | --help | 0.39 | 0.17–0.97 | 0.14 | 58.8 | 8321 |
| npm | route | 2.9 | 2.21–4.45 | 1.04 | 67.5 | 956 |
| npm | context | 0.43 | 0.3–0.77 | 0.17 | 60.3 | 2467 |
| local | --help | 0.36 | 0.22–0.86 | 0.14 | 58.7 | 8489 |
| local | route | 3.0 | 2.04–4.45 | 1.06 | 69.6 | 956 |
| local | context | 0.52 | 0.26–0.83 | 0.18 | 60.6 | 2467 |

Para reproduzir, executar os comandos `--help`, `route explain --json corrigir teste` e `context brief --task login --json` via Node e `bin/orquestrador-maestro.js`. Usar GNU time com formato `%e %U %S %M`, somar CPU de usuário e sistema, contar bytes da saída redirecionada e descartar a primeira rodada. Todos os 60 processos retornaram zero. Saída local não mede tráfego de rede. O custo de CPU da rota justifica um perfil de execução em máquina ociosa antes de decidir sobre cache. Qualquer cache precisa invalidar alterações de Git, catálogo e instruções. O [experimento sobre DEV](evidence/roteamento.md) sugere corrigir primeiro a decisão.

## EVD-P02 · Persistência

Teste sintético de `runtime/store/json-file-run-store.js` local em tmpfs, um processo, sem concorrência entre escritores. Inicializar um arquivo v1 com todas as COLLECTIONS vazias exceto runs, IDs sequenciais a partir de r0 e campo data de 512 letras a por registro. Usar o mesmo objeto no último ID, duas operações de aquecimento por método e 11 repetições com performance.now. Primeiro sobrescrever via saveRun, depois consultar via getRun. Tamanho após persistência.

| Registros | Bytes | Mediana de escrita ms | Mediana de leitura ms | Intervalo de leitura ms |
|---:|---:|---:|---:|---:|
| 10 | 6.034 | 15,99 | 1,47 | 0,13–10,25 |
| 1.000 | 562.324 | 14,35 | 6,66 | 2,43–11,66 |
| 10.000 | 5.629.324 | 143,52 | 90,72 | 52,04–222,89 |

O tamanho afeta a leitura integral e a regravação. A diferença entre os dois primeiros tempos de escrita ilustra o ruído do ambiente. A amostra grande não demonstra que clientes reais atingem esse tamanho. Antes de migrar, coletar voluntariamente distribuição de tamanho, frequência de escrita e contenção, reproduzir com disco persistente e comparar retenção limitada com outro backend. Preservar exclusão mútua e recuperação. Ver [FND-E02](07-architecture-audit.md).

## EVD-P03 · Economia de IA

Releitura do [ensaio OMP](../architecture/OMP_BENCHMARK.md), de 18/12, com Haiku e três tentativas por célula. No caso simples, a mediana reportada do caminho direto foi US$ 0,00318 contra US$ 0,00470 nativo, ambos com três testes finais aprovados em três. Com planejador fixo, US$ 0,00678 e dois sucessos. Na tarefa padrão, US$ 0,00753 com seleção automática contra US$ 0,00469 nativo, ambos com três sucessos. O preço estimado de API não é a fatura do usuário. Um planejador adicional repete parte do contexto de sistema mesmo com cache. Modelo, revisão, cache, quotas, plano e tentativas alteram o denominador.

Não usar essas medianas para anunciar economia. O [método do harness](../benchmark.md) exige execução real elegível, isolamento, proveniência, entradas reproduzíveis, consumo confiável e validação. Aplicar também o mínimo declarado de 20 pares da [especificação](../product/PRODUCT_SPEC.md). Não houve novas chamadas pagas. A [certificação](../product/REAL_PROVIDER_CERTIFICATION.md) registra correções com custo desconhecido.

Para um piloto, somar custo reportado de planejamento, implementação, revisão e falhas por condição, dividir por entregas aceitas e informar separadamente cobertura de medição, tempo humano e tentativas. Com custo ausente, relatar intervalo observado parcial e contagem faltante. Com zero aceites o indicador fica indefinido. Fixar modelo e versão, bloquear troca de conta silenciosa, separar cache frio e quente, parear fixtures e ordem, e cobrar orçamento antes de cada repetição. Detecção de estado, diff, filtros de escopo e verificação local permanecem determinísticos.

## Sustentabilidade

A CLI e o Bridge stdio podem operar localmente. Não há custo observado de servidor por instalação. Builds, armazenamento, suporte por sistema, atualização de integrações e licenças de ferramentas externas têm custo desconhecido. O pacote, o volume instalado e os tempos estão no [baseline](evidence/baseline.md). Registrar horas de suporte por classe de incidente, tempo de CI e dependências por canal antes de fixar preço ou margem. Manter o núcleo aberto enquanto a hipótese de retorno não for provada. Só testar suporte pago se equipes demonstrarem necessidade recorrente de implantação e auditoria.

## Impacto da própria auditoria na distribuição

Uma simulação de `npm pack --dry-run --json` na cópia local, antes e depois da entrada dos relatórios, passou de 1.155 para 1.199 arquivos e de 2,43 para 2,84 MB compactados, aproximadamente 0,41 MB adicionais. O pacote inclui 41 documentos Markdown e três capturas. A contagem dos arquivos é independente dos ajustes editoriais finais. O site indexou 218 documentos no lugar de 177. Os materiais foram sanitizados, mas essa inclusão aumenta o download de todos os usuários. Antes de publicar, decidir se a revisão deve seguir a política de exclusão já usada para docs/research e docs/evidence. Manter no repositório um índice acessível em qualquer caso. A auditoria não editou package.json ou o gerador do portal.
