# Revisão estratégica do Orquestrador Maestro

24 de dezembro de 2026 · [Resumo executivo](00-executive-summary.md) · [Veredito](22-final-verdict.md) · [Fichas de execução](backlog/iniciativas.md)

Este diretório documenta uma auditoria. Recomendações, ADRs e especificações são propostas. A auditoria inicial preservou o produto. A [implementação posterior de orquestração por conversa](evidence/orquestracao.md) segue uma autorização separada e está fora do baseline. Referências de código sem versão usam a [captura de trabalho](evidence/baseline.md). O relatório distingue estado entregue, trabalho local e hipóteses.

## Percurso de leitura

- [00 — Decisão de investimento](00-executive-summary.md)

- [01 — Como o instalador virou um executor de trabalho](01-project-history.md)

- [02 — Redescoberta do problema](02-problem-discovery.md)

- [03 — Mercado e alternativas](03-market-research.md)

- [04 — Uma tese que pode ser refutada](04-product-strategy.md)

- [05 — O que o produto faz e o que merece investimento](05-feature-inventory.md)

- [06 · Da descoberta à decisão de aplicar](06-ux-ui-audit.md)

- [07 · Arquitetura auditada](07-architecture-audit.md)

- [08 · Qualidade do código](08-code-quality-audit.md)

- [09 · Segurança, confiabilidade e operação](09-security-audit.md)

- [10 — O que passa e o que ainda pode falhar](10-testing-audit.md)

- [11 — Quanto custa chegar a uma resposta útil?](11-performance-costs.md)

- [12 — Se começássemos hoje](12-greenfield-challenge.md)

- [13 — Da implementação atual à direção escolhida](13-gap-analysis.md)

- [14 — Pré-mortem](14-red-team.md)

- [15 — Scorecard de produto](15-product-scorecard.md)

- [16 — Arquitetura alvo para uma decisão de retomada](16-target-architecture.md)

- [17 — Roadmap de investimento](17-product-roadmap.md)

- [18 — Ordem segura de refatoração](18-refactoring-plan.md)

- [19 — O que mudaria o veredito](19-validation-strategy.md)

- [20 — Pitch executivo · Retome a tarefa sabendo o que ainda falta provar](20-product-pitch.md)

- [21 — O melhor argumento para não investir](21-anti-pitch.md)

- [22 — Veredito final](22-final-verdict.md)

## Material de apoio

O [conselho](evidence/conselho.md) registra as 15 perspectivas e a arbitragem. EVD identifica evidência, FND um achado, HYP uma hipótese, DEC uma decisão proposta, INIT uma iniciativa e EXP um experimento. Cada iniciativa indica evidência, teste e critério de saída. Arquivos de apoio são sanitizados para documentação pública.

- [Fichas para execução futura](backlog/iniciativas.md)

- [ADR-R01 · Uma leitura compartilhada do resultado](decisions/001-continuidade.md)

- [ADR-R02 · Limite da autonomia](decisions/002-execucao.md)

- [Arquitetura observada · processos e sequência](diagrams/asis.md)

- [TO-BE · Continuidade verificável](diagrams/tobe.md)

- [Baseline reproduzível · 24/12/2026](evidence/baseline.md)

- [Pareceres independentes e arbitragem](evidence/conselho.md)

- [Engenharia · pareceres e reprodução](evidence/engenharia.md)

- [Pareceres independentes sobre o produto](evidence/pareceres-produto.md)

- [EVD-B04 · O backup listado é recusado pelo restaurador](evidence/rollback.md)

- [EVD-B03 · A configuração influencia o tamanho estimado da tarefa](evidence/roteamento.md)

- [EVD-F01 · Índice de superfícies](evidence/superficies.md)

- [Sessões de terminal e decisões de uso](evidence/ux-terminal.md)

- [Navegação web e limites de reprodução](evidence/ux-web.md)

- [SPEC-01 · Instalação com escopo compreensível](specs/01-primeiro-uso.md)

- [SPEC-02 · Mostrar o que foi comprovado](specs/02-resultado.md)

- [SPEC-03 · Retomar sem herdar autorização](specs/03-retomada.md)
