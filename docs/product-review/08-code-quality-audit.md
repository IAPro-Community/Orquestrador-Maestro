# 08 · Qualidade do código

**O maior custo de evolução está no ponto de decisão de uma entrega.** O executor central já era a função mais ramificada da tag e acumula novas políticas na árvore de desenvolvimento. A quantidade absoluta de funções complexas aumentou, mas sua proporção caiu. As medições não sustentam uma conclusão de deterioração uniforme.

## Comparação reproduzível

[Script, escopo e pareceres de engenharia](evidence/engenharia.md) · EVD-E01 e EVD-E03. Código da tag contra código local, incluindo mudanças em curso. O script analisa JS, JSX, CJS, MJS e TS nas raízes selecionadas. Exclui testes com a convenção indicada, documentação, cópias de skills, instaladores shell e PowerShell. Os instaladores têm revisão de contratos e operação separada.

| Medida | v1.3.1 | Local |
|---|---:|---:|
| Arquivos no recorte | 283 | 315 |
| Linhas físicas, incluindo comentários e espaços internos | 47.516 | 51.339 |
| Funções com corpo, incluindo callbacks | 3.328 | 3.940 |
| Complexidade aproximada acima de 20 | 118 (3,55%) | 129 (3,27%) |
| Mais de 100 linhas | 65 | 70 |
| Ligações locais encontradas por análise sintática | 581 | 676 |
| Componentes com ciclo | 1 | 1 |
| Janelas distintas de oito linhas repetidas entre arquivos | 189 | 189 |

Complexidade ciclomática aproximada (CC) começa em 1 e soma condições, laços, casos de seleção, blocos de captura, ternários e operadores de curto-circuito. A coluna C soma também a profundidade das decisões como aproximação de esforço cognitivo. Cada função aninhada tem contador próprio. Esses indicadores locais orientam inspeção, sem equivalência a uma ferramenta certificada ou a uma contagem de defeitos.

| Arquivo e linha local | Função | Linhas | CC | C |
|---|---|---:|---:|---:|
| `runtime/application/maestro-application.js:780` | `executePreparedRun` | 557 | 234 | 293 |
| `scripts/skill-catalog.js:824` | `validate` | 267 | 123 | 243 |
| `cli/commands/context.js:49` | `handleTargetsCommand` | 466 | 96 | 240 |
| `bin/orquestrador-maestro.js:603` | `readNativeRollbackPlan` | 146 | 85 | 149 |
| `runtime/planner/skill-router-v3.js:203` | `resolve` | 241 | 82 | 119 |
| `cli/commands/go.js:14` | `handleGoCommand` | 526 | 76 | 105 |
| `runtime/runs/goal-loop-policy.js:14` | `assessGoalCorrection` | 159 | 73 | 88 |
| `runtime/application/maestro-application.js:461` | `createRun` | 181 | 72 | 77 |
| `runtime/interaction/task-session.js:263` | `executeTaskSession` | 149 | 71 | 102 |

## Causas e intervenções

### FND-E01 · O resultado e seus efeitos estão acoplados

Na tag, `executePreparedRun` ocupa 498 linhas, CC 177 e C 221. Na árvore local, a mesma função coordena provider, estado da execução, qualidade, revisão, evidência, resolução e orçamento. Mudar uma decisão exige considerar as demais gravações e eventos. Exemplo concreto em `maestro-application.js:1324–1335`, onde a atualização de orçamento e o retorno composto dependem de novo acesso ao store.

**Intervenção de esforço médio e risco alto.** Registrar sequências para execução concluída, bloqueio de modelo, cancelamento, timeout, verificação ausente, falha de revisão e custo desconhecido. Extrair primeiro uma decisão pura com entradas explícitas e testar lado a lado. Preservar no coordenador os efeitos e sua ordem. Comparar estado final, eventos normalizados, cobranças, vínculo de evidências e quantidade de despachos. Reverter a extração se houver diferença sem decisão funcional. Evitar nova hierarquia de classes e migração global para TypeScript. Usar os contratos JS existentes e tipos locais quando diminuírem ambiguidades.

Base de paridade em `runtime/application/__tests__/{prepared-run,resolution-lifecycle,provider-routing-contract}.test.js` e `runtime/runs/__tests__/submission-worker.test.js`.

### FND-E03 · Integração de hooks chama a própria camada de entrada

`scripts/harness-hook.js:116–117` importa o registro e o instalador. `runtime/integrations/harness/installer.js:169–171` volta ao script para editar configuração. `registry.js:185` faz o mesmo para renderizar o esperado. O carregamento tardio é intencional e evita inicialização prematura. O ciclo detectado é estrutural, sem falha de inicialização observada.

**Intervenção pequena a média, risco médio.** Extrair apenas renderização e edição de configuração para módulo sem dependência do comando. Preservar CLI e localização do hook instalado. Validar status, simulação, reinstalação idempotente, conservação de entradas alheias e remoção com `tests/harness-installer.test.js` e `tests/harness-contract.test.js`. Recalcular o grafo. Se for preciso alterar o formato instalado, adiar e manter a carga tardia atual.

### FND-E08 · Duplicação precisa de triagem por contrato

O detector considera linhas aparadas e ignora linhas vazias e comentários isolados mais comuns. Janelas podem se sobrepor. Uma contagem de janelas não mede linhas removíveis. São 44 entre `bin/orquestrador-maestro.js` e `cli/shared-context.js`, 27 entre `orquestrador/bin/check-dev-gates.js` e `dev-context-tools.js`, e 15 entre os roteadores do runtime e do site.

- **Consolidar com baixo esforço e risco médio** · `run` aparece idêntico em `bin/orquestrador-maestro.js:291` e `cli/shared-context.js:79`. Reutilizar o helper após conferir diretório, ambiente, sinais, stdio e exit codes em instalação, verificação e rollback. Manter wrappers quando o script precisar funcionar sozinho após instalação parcial.
- **Preservar com teste** · O roteamento browser/runtime possui teste de paridade em `site/tests/router-parity.test.mjs`. Expandir casos com acentos, empates, entradas sem intenção e conflitos entre regras antes de considerar compartilhamento. Extrair pacote agora adicionaria distribuição e compatibilidade de módulos.
- **Dividir apenas em mudança funcional** · Extrações independentes por subcomando em `context.js` e `go.js` reduzem risco de alterar comandos vizinhos. Esforço médio, risco médio. Comparar saída textual, JSON, códigos e efeitos no disco. Para `skill-catalog.js` e rollback, separar validadores mantendo precisão dos diagnósticos. Esforço médio e risco alto no rollback. Usar `tests/{cli-command-smoke,skill-catalog.validate,rollback-input}.test.js`. Uma simples redução de CC não justifica enfraquecer validação.

### FND-E09 · Código possivelmente desconectado

O grafo considera imports literais, inclusive tardios, e construções estáticas selecionadas com `path.join`. Doze módulos do runtime não receberam referências nessa aproximação, incluindo índices exportados. `runtime/events/epoch-sequencer.js`, `runtime/runs/run-lifecycle-state-machine.js` e `runtime/planner/mission-brief-builder.js` aparecem em testes dedicados, respectivamente `f3-epoch-sequencer`, `r3-run-state-machine` e `mission-brief-builder`. Há risco de manter modelos paralelos de comportamento e tomar seus testes como garantia de integração.

Antes de remover, procurar consumidores dinâmicos e externos, consultar contratos distribuídos e obter rastros de carregamento para as jornadas críticas. Esforço pequeno para classificar, risco alto para remover sem conferir compatibilidade. Se o módulo for apenas infraestrutura de teste, classificá-lo assim. Evitar conectá-lo artificialmente ao produto para justificar a existência.

## Estado, tipagem e erros

As estruturas congeladas na sessão e a validação de manifestos na admissão explicitam contratos úteis. Há convenções diferentes de erro entre CLI, runtime e JSON-RPC. `runtime/interaction/result-lifecycle.js:43–46` filtra códigos e converte erros inesperados em `APPLY_FAILED`, enquanto o Bridge trata exceções de transporte sem publicar o conteúdo interno. Manter essa separação e testar o mapeamento dos efeitos, especialmente FND-E04 em [Segurança](09-security-audit.md). A tipagem do benchmark TS não cobre esses caminhos JS.

**Ordem sugerida** — Resolver primeiro a ambiguidade de entrega e reversão, proteger os contratos, depois simplificar o executor. O ciclo de hooks e as duplicações entram quando houver trabalho nos respectivos módulos. Comparar com o [plano de refatoração](18-refactoring-plan.md).
