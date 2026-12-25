# SPEC-01 · Instalação com escopo compreensível

Proposta para [INIT-04](../backlog/iniciativas.md). Usuário com ou sem ferramentas detectáveis quer experimentar o Maestro sem mudar integrações que não escolheu. [EVD-B02](../evidence/baseline.md), [FND-B03](../evidence/roteamento.md) e [FND-U03](../06-ux-ui-audit.md).

1. **Descoberta.** Exibir Node mínimo, versão e comandos realmente incluídos no pacote escolhido. Levar do objetivo a uma tarefa local reproduzível com um teste e uma decisão. Relegar o catálogo completo à consulta. Apresentar init-dev como escolha e explicar os arquivos criados.
2. **Preparação.** Usar a mesma seleção para prévia, execução e resumo. Apresentar núcleo, perfis, hooks e plugin separadamente. Em primeira instalação interativa sem seleção, oferecer núcleo. Sem TTY, indicar seleção necessária para extras. Preservar alvos geridos em atualização. Documentar migração do padrão atual com opção explícita para perfis em massa e escolha separada do plugin.
3. **Recuperação.** Ao interromper, explicar etapa e como verificar. Na remoção, diferenciar backup, memória humana e plugin remanescente, com caminho explícito de remoção. Nunca inferir autorização para apagar conteúdo humano.
4. **Primeira rota.** Distinguir os arquivos operacionais intactos criados por init-dev, mantendo-os no diagnóstico. Só descontar da estimativa automática quando sua origem for confirmada e não forem alvo do pedido. Sem procedência confiável, manter o sinal e explicar a causa.

**Aceite.** Em home novo sem TTY, nenhuma integração inesperada. Em instalação existente, reexecução não desabilita escolhas anteriores. Dry-run não grava alvos e enumera todos os efeitos planejados. Em projeto vazio, criar estrutura e repetir a mesma intenção não altera o nível por si só. Modificar intencionalmente documentação ou código continua visível. Preservar sintaxe atual e testar snapshots de saída automatizada. Entregar mudança de padrão somente com aviso e caminho de compatibilidade.
