# ADR-R02 · Limite da autonomia

**Estado proposto. DEC-03.** Condicionar expansão da execução desacoplada à recuperação demonstrada por capacidade, versão e ambiente. Relaciona [FND-E06](../09-security-audit.md) e [INIT-01](../backlog/iniciativas.md).

## Decisão

Conservar admissões e histórico. Uma reserva expirada não autoriza novo efeito. Se a atividade do processo original não puder ser determinada, manter quarentena e solicitar reconciliação humana. Preservar os estados de execução e derivar separadamente entrega validada por critério. Bloquear correções automáticas quando o custo exigido pela política for desconhecido.

## Alternativas

Reiniciar o trabalho imediatamente favorece disponibilidade e arrisca repetir efeitos. Remover o worker elimina essa classe de risco mas perde trabalho supervisionado já utilizável. Exigir serviço permanente adicionaria instalação, monitoramento e suporte a sistemas operacionais sem eliminar a necessidade de verificar o provedor.

## Consequências e reversão

O operador poderá esperar mais por recuperação. Exibir a pendência e o dono antes de liberar a cópia. Revalidar no [experimento EXP-05](../19-validation-strategy.md) com reinício, perda do worker e saída sem alteração. Se algum caso permanecer ambíguo, conservar o modo supervisionado e a capacidade desabilitada para novas admissões afetadas. Não apagar registros ou reexecutar pendências ao voltar de versão.
