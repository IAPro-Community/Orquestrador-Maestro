# 09 · Segurança, confiabilidade e operação

**Conclusão** — Manter a execução durável supervisionada e experimental. Antes de ampliar a distribuição, resolver a auditoria do site e revisar consentimento e recuperação. Os achados têm alcances diferentes. O primeiro afeta controle da execução externa, o segundo a cadeia do portal, e os demais a confiança do usuário.

Inspeção defensiva de contratos e workflows, análise dos três lockfiles em 24/12/2026, testes existentes e [registro de evidências](evidence/engenharia.md). Sem ataque, alteração de dados de produção, acesso a contas reais ou conclusão de conformidade. O [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) e o [OWASP Top 10:2025](https://owasp.org/Top10/2025/) orientam os critérios de controle de acesso, cadeia de suprimento, integridade, registro e tratamento de exceções aplicáveis. O núcleo é local, com fronteiras adicionais de sistema operacional, subprocessos e ferramentas externas.

## Riscos prioritários

| ID | Fato e confiança | Impacto e decisão |
|---|---|---|
| FND-E06 · P0 para ampliar autonomia | Ensaios Linux documentados em `7c9ede3` apontam provider ainda ativo após morte do worker e Claude encerrado sem produzir a escrita. Alta para esses ensaios. | Quarentena pode coexistir com modificações em curso. Exigir término observável, escopo inspecionado e prova de efeito antes de disponibilizar correção sem supervisão. |
| FND-E05 · P1 para o site | Resultado direto do npm nesta coleta, detalhado abaixo. Alta para presença no lockfile, uso do caminho afetado em produção não demonstrado. | Risco de indisponibilidade no processamento e falha no gate de dependências. Tratar o portal separadamente do pacote CLI. |
| FND-E04 · P1 antes de promover a sessão | `runtime/interaction/apply-result.js:38–61` admite aplicação mesmo se o arquivo de reversão não puder ser registrado. `result-lifecycle.js:42–47` retorna sucesso sem informar disponibilidade de undo. Alta por inspeção, frequência desconhecida. | A pessoa pode confiar em uma reversão indisponível. Exibir separadamente alteração aplicada e reversão disponível, com instrução de inspeção manual quando necessário. |
| FND-E07 · P1 para privacidade | Nas duas árvores, `cli/commands/ops.js:118–128` aceita configuração parcial com versão de consentimento atual e campo de ativação ausente. Alta para a condição lógica. Nenhum envio indevido observado. | Condicionar o envio a autorização booleanamente explícita. O risco requer também destino e chave. Preservar instalação nova desligada, testar campos ausentes, valores inválidos e consentimento vencido. |

### Dependências e distribuição

O comando `npm audit --package-lock-only --json` foi executado em cada diretório. Valores de `metadata` no npm 10.9.2, incluindo propagação transitiva conforme a [documentação do npm audit](https://docs.npmjs.com/cli/v10/commands/npm-audit/).

| Escopo local | Dependências reportadas | Altas | Demais severidades |
|---|---:|---:|---:|
| Raiz | 47 | 0 | 0 |
| `site` | 1.276 | 35 | 0 |
| `benchmark-harness` | 32 | 0 | 0 |

As 35 entradas resultam de sete avisos distintos identificados nos objetos `via`, propagados inclusive para `@docusaurus/core` e `@docusaurus/preset-classic`. O lockfile do portal é igual ao da tag. O resultado depende da data e da base consultada. Os outros dois lockfiles diferem da tag. Zero avisos nessas duas árvores locais não certifica o pacote já instalado, ferramentas opcionais ou CLIs externos.

- `domutils` está travado em 3.2.2 e 2.8.0. Avisos [42h4](https://github.com/advisories/GHSA-42h4-gpjh-8xhf), [qx47](https://github.com/advisories/GHSA-qx47-vpjg-465w), [f3vc](https://github.com/advisories/GHSA-f3vc-4w2g-4762), [5pwf](https://github.com/advisories/GHSA-5pwf-qwq7-cwxj), [pvqx](https://github.com/advisories/GHSA-pvqx-4ghw-x6gp) e [67qx](https://github.com/advisories/GHSA-67qx-9g9r-35qr).
- `parse5` possui versões 7.3.0 e 8.1.1 no lockfile. O npm marcou um nó. Conferir os intervalos corrigidos em [wp8c](https://github.com/advisories/GHSA-wp8c-jm64-5g84) antes de atualizar.

**Aceite** — Em mudança isolada, comparar atualização compatível dos pacotes superiores e resolução transitiva suportada. Evitar atualização forçada. Exigir instalação limpa, nova auditoria, build Docusaurus, paridade de roteamento e teste de navegação. Se o fornecedor ainda não oferecer caminho compatível, documentar exposição, responsável e condição de revisão. Uma exceção não equivale a gate aprovado. Reverter o conjunto de manifesto e lockfile em caso de regressão e manter a publicação suspensa se persistir o bloqueio.

### Controles e fronteiras de confiança

| Fronteira | Evidência observada | Validação de continuidade |
|---|---|---|
| Conta local e Bridge | `runtime/bridge/stdio-server.js` trata stdio. `memory-write.js:27–45` exige ativação e restringe campos. O processo local é parte da confiança. | Rodar contratos de escopo entre projetos, worktrees, memória e confirmação. Não extrapolar para acesso multiusuário remoto. |
| Provider e conta | `runtime/accounts/nexus.js` delega conta ao Nexus. `runtime/providers/process-execution.js:29–79` filtra nomes sensíveis de variáveis, aplica política e evita shell no despacho. | Perfis, modelos e permissões variam por CLI. Exercitar contas sintéticas, recusa explícita e ausência de troca silenciosa. O ambiente filtrado não isola todo o sistema de arquivos. |
| Testes do projeto | `runtime/interaction/task-session.js:263–295` congela verificações e marca ausência de provas. `runtime/verification/engine.js` limita comando e tempo. | Exigir projeto confiável ou isolamento externo. Mesmo uma tarefa de teste permitida executa código do projeto. Separar verificador alterado, inexistente e aprovado. |
| Dados e logs | `runtime/store/json-file-run-store.js` solicita modo restrito em POSIX. `runtime/telemetry/diagnostic-sanitizer.js` separa diagnóstico. `apply-result.js` guarda o último patch local em base64. | Base64 é reversível. Tratar histórico, patches, backups, conversas e relatórios como dados do projeto. Informar localização e descarte. Confirmar permissões efetivas de cada sistema operacional. |
| Telemetria | `cli/commands/ops.js:105–176,236–255,306–334` exige destino aceito e chave. Desativada na criação. A leitura inicial pode gravar configuração local. A árvore de desenvolvimento acrescenta permissões restritas e tratamento de flags. | Comparar campos transmitidos com o [modelo de privacidade](../privacy-model.md) usando apenas coletor local sintético. Revisar finalidade, retenção e identificador pseudônimo antes de medir adoção. |
| Concorrência | EVD-E02, `submission-supervisor.js` e `reconciliation.js`. Reserva, controle de posse e quarentena limitam repetição. | Verificar cancelamento antes e depois do despacho, perda de conexão, repetição da chave do cliente e retomada sem redisparo incerto. |

Para FND-E04 simular falha da persistência em fixture, confirmar que um registro anterior não é anunciado como reversão da aplicação atual e que edições posteriores em conflito são preservadas. Para FND-E07 cobrir opt-in válido, desativação explícita, ambiente desabilitado e configuração parcial. As suítes de referência incluem `tests/{telemetry,security-contract,cli-interactive-session,rollback-input}.test.js`.

## Operação e resposta

1. **Execução interrompida** — Consultar submissão e Run. Em estado incerto, suspender novas escritas, confirmar encerramento dos processos do trabalho, preservar a cópia e inspecionar diferenças. Só reconciliar sob responsabilidade explícita. O [registro de 23/12](../product/REAL_PROVIDER_CERTIFICATION.md) também distingue ensaio com reinício supervisionado de uso por uma noite inteira.
2. **Histórico indisponível** — Pausar escritores, conservar estado e backups localmente, validar uma cópia separada e comparar IDs, evidência e submissões antes de recuperar. O rename sincronizado protege uma geração. Restauração de perda de disco e metas de recuperação permanecem sem ensaio comprovado. Evitar recriação silenciosa de um store corrompido.
3. **Atualização e rollback** — `scripts/update-migrations.js` e `bin/orquestrador-maestro.js:574–924` cuidam do estado instalado. Testar backup e restauração em home descartável. Tratar reversão de pacote, restauração de histórico e undo de patch como operações distintas.
4. **Entrega** — EVD-E08 identifica nove workflows e 46 referências `uses:` com SHA completo e comentário. `security.yml` inclui CodeQL e auditorias das três raízes. `release.yml` exige SHA, ancestralidade em main, gates, identidade do artefato e nova consulta de CI. `pages.yml` possui fluxo próprio. Conferir cada resultado no SHA real. Permissões efetivas de ambientes protegidos e rotação de segredos não foram verificadas.

Registrar duração até recuperação, processos sobreviventes, divergências de prova e retornos de rollback por plataforma em relatórios sanitizados. Não inferir saúde operacional de um ACK ou da ausência de alertas.

## Recuperação de versão verificada durante esta auditoria

Além dos controles de entrada, existe uma falha operacional reproduzida no consumidor do próprio relatório de atualização. [FND-B04](evidence/rollback.md) exige correção antes de contar com rollback como mitigação. A [iniciativa INIT-00](backlog/iniciativas.md) mantém a recusa de operações ambíguas e propõe compatibilidade apenas onde a equivalência for demonstrável.
