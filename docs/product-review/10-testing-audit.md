# 10 — O que passa e o que ainda pode falhar

**Resultado decisivo.** O conjunto de testes é extenso, mas não detectou a incompatibilidade entre o backup produzido por update e o leitor de rollback no ciclo real. [EVD-B04](evidence/rollback.md) é uma evidência de produto mais importante que uma soma de aprovações.

## EVD-T01 · Execução desta auditoria

Condições e SHAs no [baseline](evidence/baseline.md). Resultados de 24/12/2026. Para evitar interferência com outras suítes locais, a execução final da árvore de desenvolvimento foi repartida por arquivo, sem modificar o runner. Os totais são uma recomposição, não uma certificação da execução serial do comando npm test.

| Unidade | Resultado observado | Limite |
|---|---|---|
| Tag 1.3.1 e cópia local, npm run test:smoke | 5 de 5 arquivos em cada uma | Subconjunto, não somar às suítes |
| Desenvolvimento, seleção de scripts/run-tests.js | 259 arquivos, 1.879 testes, 1.860 passaram e 19 pulados, zero falhas finais | 257 arquivos com 1.849 aprovações e 19 pulos. Outros 11 casos nos dois arquivos restantes repetidos separadamente |
| TUI isolada, OMP 19.8.2 e Bun 1.4.5 | 14 de 14 passaram | Conjunto pulado na suíte acima e exercitado [à parte](evidence/ux-terminal.md). Inferência simulada |
| Sessão clássica | 23 de 23 passaram | Sobreposição com a suíte principal |
| Benchmark, npm run bench:test | 209 passaram e 2 pulados entre 211 | Primeira execução exportada teve duas falhas por ausência de .git. Repetição no clone com histórico e dependências locais, sem falhas. Pulados disponibilidade e execução de OpenCode |
| bench:list, bench:validate, bench:typecheck | 13 cenários listados, três comandos retornaram zero | Sem inferência real |
| npm run validate, validate:paths, memory:contract e skills:contract-audit:strict | Sucesso, incluindo 59 skills canônicas e 82 públicas | Contrato estrutural não avalia qualidade das instruções |
| bash scripts/test-install.sh --full | Passou na repetição completa | Linux, diretório temporário |
| npm --prefix site run check:router-parity | Um teste aprovado | Apenas roteador v2 |
| Build de produção do site, antes dos relatórios | Falha no MDX preexistente | [Navegação em cópia controlada](evidence/ux-web.md) |

### Reprodução e incidentes de execução

Usar a lista recursiva de arquivos com sufixos .test.js e .test.ts sob tests e runtime, ordenada, e rodar `node --import tsx --test --test-concurrency=1 ARQUIVO` em home independente por arquivo. Houve interrupções de processos com código 143 na tentativa em blocos e no agregador validate-contracts.js. Não contar esses resultados parciais. Os testes Node selecionados pelo agregador estão incluídos na varredura. Não declarar aprovação do agregador inteiro.

O limite de 400 s por arquivo atingiu doctor-strict. Houve também esgotamento de inodes temporários durante repetição e update-preservation-1-1-0. Reexecutar os sete e quatro casos respectivamente com `--test-name-pattern` ancorado no título, home separado e TMPDIR em volume com capacidade. Somar resultados TAP finais por caso sem repetir tentativas. Fora os 14 cenários OMP, os cinco pulos foram três exclusivos de Windows, certificação real opt-in e go automático condicionado. Nenhuma chamada paga. Resultados da CI anterior pertencem a seus próprios SHAs.

## Caracterização e lacunas

| Jornada e proteção atual | Destino do comportamento e teste exigido |
|---|---|
| Emissão, migração e leitura de backup, tests/rollback-input e update-preservation | **Corrigir** com INIT-00. Consumir artefato produzido, testar atualização idêntica, mudança de versão, edição humana e conflito |
| Sessão, extensão, CLI e telemetria | **Preservar** autorização, cancelamento, ausência de inferência do host e proteção de arquivos. **Redesenhar** estado sem prova, cota e aviso de reversão |
| Roteadores, corpus v2 e contratos de skill | **Corrigir** contaminação por DEV no [caso controlado](evidence/roteamento.md). Incluir intenção natural e contexto humano relevante |
| Bridge stdio, tests/cli-durable-worker-e2e e runtime/runs | **Preservar** admissão idempotente e escopo. **Impedir** reenvio após efeito incerto. Confirmar processo real encerrado e critério de escrita atendido |
| Navegação, contraste e foco | Automatizar percurso móvel, busca vazia e links de documentação após build. Guardar capturas limpas, incluir leitor de tela humano na homologação |
| Benchmark e transferência | Acrescentar teste de duas sessões com mudança entre verificação e aceite. O cenário cross-session-migration pede serialização de dados da aplicação de exemplo, não essa jornada |
| Plugin automático e entradas legadas | **Retirar** escolhas implícitas com compatibilidade anunciada, preservar instalação explícita e diagnóstico de migração |

Para refatorações, executar [a matriz de paridade](18-refactoring-plan.md) no SHA anterior e candidato, incluindo schema JSON, códigos de saída, arquivos escritos, recuperabilidade, ordem dos efeitos e próxima ação. Para publicação, validar pacote real e plataformas previstas pela CI. Nenhum ACK, cobertura de linhas ou teste de shim comprova execução real.
