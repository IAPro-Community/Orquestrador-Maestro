# Baseline reproduzível · 24/12/2026

## EVD-B01 · O que foi medido

Linux x86-64, 16 CPUs visíveis, diretórios temporários em tmpfs e segundo volume em disco para repetições. Node 22.17.0, npm 10.9.2, Git 2.53.0, PowerShell 7.4.5. O host executava outras suítes. Tempos são diagnósticos. Não extrapolar para Windows, macOS ou hosts dedicados.

| Linha | Referência e método | Resultado |
|---|---|---|
| Pública | [Registro 1.3.1](https://registry.npmjs.org/@iapro%2forquestrador-maestro-cli/1.3.1), npm pack por versão exata, extração e dependências sem scripts em diretório isolado | 1.231 entradas, 2.496.773 bytes compactados e 7.756.521 descompactados. Só orquestrador-maestro no bin |
| Canônica | [Tag](https://github.com/IAPro-Community/Orquestrador-Maestro/releases/tag/v1.3.1) e main remota em ee00b867bda67dc98a79f9b10f94b42fcde4c92e. Git archive, npm ci, pack dry-run e comparação por caminho e bytes | Todos os 1.231 arquivos do tarball coincidiram com a árvore da tag. Dry-run com mesmos tamanhos. Não equivale a atestar a cadeia de publicação |
| Desenvolvimento | feat/omp-cli, 6c5a685fa7293a6593e167204b93059869193c2f mais seis diferenças, antes desta auditoria. npm ci em cópia exportada | 1.155 entradas e 2.433.915 bytes em dry-run, inclui maestro-cli. Versão interna ainda 1.3.1 |

O clone tinha a main local antiga, dependências extras e tipos de Node fora do intervalo. Sem reset, troca de branch ou sincronização pessoal. Os hashes SHA-256 identificam as diferenças da captura. O commit sozinho não reproduz o experimento completo.

```text
435f880146e8ac84a383a1cfeffe6e42ceeadb8f72bf479abbd41a0c9b0f037d  cli/extensions/omp/host-model.mjs
c0c5e9fbb9d323017771bbc2dd73a42f5d4d62bfe474d103c82d6ba922f65200  cli/launcher/index.js
5861326d5f5d5cb13b64a65e66ebf90a6365a383c3a4cf20f75d3aec1108f7c0  tests/e2e/omp-harness.js
3bbbe7354708e159a29048ba1231131bf35b959084bd84895ec8044b1ed3f8be  tests/e2e/omp-tui.e2e.test.js
1709ba60d8c80dc94ffd5a16ca269203e13a40842c2163d9f41f85821635d199  tests/launcher.test.js
6bfaa9251dee7e18330f318d00a03f3d05d3434f32badd2c409439133aea0775  tests/security-contract.test.js
```

Usar git archive por SHA, complementar a cópia local somente com os arquivos acima, verificar hashes e instalar com npm ci. Criar HOME e TMPDIR descartáveis, diferentes do projeto, sem chaves, com PATH limitado a Node, npm, PowerShell e utilitários do SO. Usar CI=true, entrada não interativa e ORQUESTRADOR_MAESTRO_SKIP_CLI_UPDATE=1. Isso separa a atualização de conteúdo da troca global do pacote. Para testes de árvore Git, usar checkout descartável com metadados. Não executar no home pessoal.

## EVD-B02 · Da instalação à remoção

No pacote extraído, em repositório Git sintético com README versionado, executar cada linha com o prefixo `node CAMINHO_DO_PACOTE/bin/orquestrador-maestro.js`. A tabela combina a primeira passagem com repetição administrativa em outro home limpo. Sem provider autenticado.

| Comando ou sequência | Observação |
|---|---|
| version, verify antes de instalar | 1.3.1, verificação recusada como esperado |
| install --dry-run | 28 linhas, enumera perfis e pós-cópia, sem anunciar instalação de plugin Desktop |
| install, verify | 289 linhas de instalação. 14 perfis verificados, 17 destinos extras e plugin Desktop instalado. 1.217 arquivos regulares no home, contra um na etapa anterior, incluindo estado auxiliar |
| doctor | A primeira passagem excedeu 50 s. Repetição em instalação limpa terminou com código zero em 150,96 s |
| init-dev | Criou 11 arquivos, [efeito no escopo](roteamento.md) reproduzido separadamente |
| route explain --json, context brief --task com a frase do caso de roteamento | Rota v3 e contexto disponíveis, código zero em ambos |
| memory record --type decision --summary "Manter login local", memory search --search login | Recuperou a decisão como não verificada |
| telemetry status, status --json, providers list | Estado remoto desabilitado, sem endpoint. Consultas retornaram zero. Listagem não comprova acesso aos provedores |
| update --non-interactive, verify, rollback --list | Na primeira passagem update ultrapassou 50 s. Em repetição com limite de 240 s terminou em 69,58 s, verify passou e havia backup listado |
| rollback --to com identificador listado | [Falha de restauração](rollback.md) |
| uninstall --non-interactive, verify | Remoção informou backup e saída zero. Verificação posterior recusada como esperado. Diretório do plugin em .codex/plugins permaneceu |

**FND-B02.** Confiança alta no ambiente sem TTY, frequência desconhecida. O launcher distingue TTY e seleção manual em `bin/orquestrador-maestro.js`, função runInstall. Não projetar o escopo observado para toda instalação interativa. A ajuda apresenta todos os alvos como escolha explícita. A prévia não torna visível o efeito adicional do plugin. Ver [SPEC-01](../specs/01-primeiro-uso.md).

No desenvolvimento, a primeira instalação interrompida aos 50 s deixou SKILLS_DISCOVERY.json ausente e o verificador detectou a falta. Esse teste de interrupção acidental não prova falha em instalações completas. Para comparação em condições normais consultar a [repetição com limite ampliado](rollback.md).

[Inventário](superficies.md) · [Suítes](../10-testing-audit.md) · [CPU e memória](../11-performance-costs.md) · [Portal](ux-web.md) · [Terminal](ux-terminal.md) · [Histórico](../01-project-history.md).
