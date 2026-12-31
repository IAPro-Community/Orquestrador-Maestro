# EVD-B04 · O backup listado é recusado pelo restaurador

**FND-B04 · P0 para a próxima atualização.** O pacote npm 1.3.1 foi exercitado duas vezes em homes diferentes. A cópia de desenvolvimento foi exercitada uma vez. Nas três tentativas a instalação, a atualização do mesmo conteúdo e a verificação retornaram zero. O rollback do identificador listado retornou 1, informando “Backup incompatível: skill duplicada no relatório: orquestrador-maestro”. O resultado demonstra indisponibilidade da restauração nesse fluxo. Não foi constatada perda de dados.

Reproduzir somente sob o [isolamento EVD-B01](baseline.md). Em projeto sintético com um único backup, CLI apontando para o arquivo JavaScript da cópia em teste, entrada sem TTY e atualização do binário global desabilitada, executar em sequência.

```bash
export ORQUESTRADOR_MAESTRO_SKIP_CLI_UPDATE=1
node "$CLI" install
node "$CLI" update --non-interactive
node "$CLI" verify
STAMP=$(node "$CLI" rollback --list | head -1)
node "$CLI" rollback --to "$STAMP"
```

Inspecionar no backup selecionado o arquivo `update-artifacts/native-skills/native-skills-report.json`. Agrupar as entradas de operations pela combinação de targetRoot e skill convertida a minúsculas, como faz o leitor.

| Cópia | Operações | Chaves únicas | Chaves repetidas | Efeito |
|---|---:|---:|---:|---|
| npm, jornada administrativa | 272 | 264 | 8 | Recusado |
| npm, repetição curta | 272 | 264 | 8 | Recusado |
| Desenvolvimento, repetição curta | 272 | 264 | 8 | Recusado |

Os 16 registros envolvidos referem-se à mesma skill e têm ação unchanged. No desenvolvimento a primeira tentativa de listar foi interrompida por falta de inodes temporários. Após liberar espaço, repeti a listagem e o rollback sobre o backup já produzido. Os dois casos npm são independentes desse incidente.

## Diagnóstico e teste ausente

O [produtor da versão pública](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/ee00b86/orquestrador/bin/sync-managed-skill.js#L160-L169) acrescenta operações ao relatório. O [leitor](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/ee00b86/bin/orquestrador-maestro.js#L582-L612) rejeita chave repetida antes de restaurar. A origem exata do segundo agendamento requer instrumentação. A incompatibilidade entre artefato gerado e consumido já é observável.

[Os testes de rollback](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/ee00b86/tests/rollback-input.test.js) incluem snapshots construídos em fixture. A regressão precisa consumir a saída verdadeira do instalador completo, com vários destinos e personalizações, inclusive na atualização sem diferenças. Não contornar o validador nem editar o backup original. Ver [INIT-00](../backlog/iniciativas.md).

## Revalidação após a auditoria · 24/12/2026

O [sincronizador Unix](../../../orquestrador/sync-skills.sh) agendava a skill obrigatória de novo quando ela aparecia na lista permitida do destino. A correção local dá preferência à origem canônica e evita a segunda operação, tanto na sincronização quanto na listagem. O leitor de backups continua rejeitando duplicatas.

| Cenário isolado no Linux | Operações | Chaves únicas | Resultado |
| --- | ---: | ---: | --- |
| Instalação e atualização da árvore `cc6f90d` | 272 | 264 | Restauração recusada |
| Instalação e atualização com a correção local | 264 | 264 | Restauração concluída |
| Instalação anterior atualizada com a correção local | 264 | 264 | Restauração e verificação concluídas |

Para reproduzir o último caso, use o isolamento do [baseline](baseline.md) e a árvore anterior na instalação. Adicione uma configuração MCP fictícia, um arquivo de hooks, uma skill local e uma nota na skill do Maestro do Codex. Registre os hashes dos quatro arquivos. Execute a atualização com o código deste diretório e compare os hashes. Rode `verify`, restaure o identificador gerado **por essa atualização**, confira os hashes novamente e repita `verify`. Os quatro arquivos permaneceram idênticos nas duas comparações. Selecionar o primeiro item da listagem em um ambiente com vários backups pode selecionar o relatório antigo. Ele continuou sendo rejeitado na reprodução.

O [teste automatizado](../../../tests/targets-sync-package-fallback.test.js) protege a geração do relatório para o destino Codex. O ensaio completo usou um ambiente descartável, com atualização global desativada e sem sessão autenticada de IA. Faltam homologação do pacote de release, uso no cliente real e repetição nos demais sistemas operacionais.
