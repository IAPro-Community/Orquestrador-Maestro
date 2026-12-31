# 22 — Veredito final

**REPOSITION · Confiança média.** Recomendo continuar investindo em uma etapa limitada, voltada a mantenedores e revisores que precisam retomar uma alteração interrompida. A promessa a testar é poder identificar o que mudou, qual verificação ainda vale e o que fazer a seguir, mesmo trocando de ferramenta. A estratégia de implementação é incremental.

A confiança é alta nos defeitos reproduzidos em Linux, média no reaproveitamento estrutural e baixa na frequência do problema e na disposição de adoção. A avaliação não presume compradores ou retorno comercial. Ver [scorecard](15-product-scorecard.md) e [pareceres divergentes](evidence/conselho.md).

## O que a trajetória ensina

- **Maiores acertos.** Instruções e estado locais, independência do cliente, integração sem serviço permanente, isolamento Git e exigência de provas. O histórico do [kit até o runtime](01-project-history.md) mostra ativos que podem sobreviver a uma mudança de posicionamento.
- **Maiores erros.** O processo de distribuição permite que um backup listado seja inutilizável. A configuração influencia o próprio julgamento de complexidade. A TUI ainda pode sugerir conclusão sem teste. A superfície cresceu sem evidência equivalente de uso recorrente. [Recuperação](evidence/rollback.md), [roteamento](evidence/roteamento.md) e [UX](06-ux-ui-audit.md).
- **Reconsiderar.** A expansão de Goal Loop como prioridade de produto, a necessidade de outro ambiente interativo obrigatório e a promessa genérica de plano de controle, também usada por [alternativas e Nexus](03-market-research.md).
- **Retirar.** Instalação implícita de integrações não selecionadas, instruções copiáveis que invocam binário ausente e atalhos de benchmark que só devolvem erro após transição. Manter o plugin por escolha explícita. Nenhuma exclusão em massa de skills sem conhecer consumidores.
- **Oportunidades.** Demonstração local com prova vencida, revisão em segunda ferramenta sem reenviar conversa, reutilização da CI como fonte de prova e retorno de uma tarefa interrompida por cota. Testar primeiro com dados fictícios.
- **Risco técnico dominante.** Recuperação de alterações em arquivos e autoridade sobre processos quando o supervisor desaparece. O [ensaio existente](../product/REAL_PROVIDER_CERTIFICATION.md) mostra por que saída zero ou quarentena podem ser insuficientes.
- **Risco de produto dominante.** Uma tarefa interrompida pode ser rara ou barata de recuperar com Git e CI. Uma vantagem facilmente incorporada pelo agente nativo não sustentaria todo o custo de compatibilidade.

## Cinco melhorias de maior impacto esperado

1. Restaurar o ciclo real de atualização e reversão, bloqueando promoção até que a própria saída do instalador seja restaurável.
2. Tornar inequívoca a diferença entre processo encerrado, alteração, prova válida, aceite e reversibilidade. Conter escrita incerta.
3. Tornar instalação e primeira tarefa previsíveis, com prévia completa, escopo mínimo escolhido e roteamento imune ao efeito do próprio init.
4. Restabelecer o portal com comandos válidos por versão, links funcionais e seleção de skill perceptível em tela estreita.
5. Testar a retomada entre duas ferramentas contra um bom PR com CI antes de financiar mais automação.

## Cinco decisões que exigem maior cautela

1. Permitir trabalho desassistido ou redisparo quando a execução anterior puder continuar ativa.
2. Mudar sem transição os padrões de instalação, autoridade de escrita ou significado dos backups existentes.
3. Transformar OMP, Nexus ou um provedor em requisito para consultar o próprio trabalho.
4. Migrar persistência ou reescrever o núcleo sem limite operacional demonstrado.
5. Precificar ou promover economia com base em amostras exploratórias, telemetria incompleta ou intenção declarada.

## Se começássemos hoje

Começaria por uma tarefa de revisão com uma prova deliberadamente vencida, uma versão manual e uma versão assistida. Preservaria Git como referência de conteúdo, a liberdade de escolher ferramenta, a aprovação humana, o histórico local e a exigência de evidência reproduzível. O restante teria de demonstrar necessidade.

O [piloto](19-validation-strategy.md) deve responder se a dor se repete, se a decisão melhora frente ao caminho nativo, se a configuração compensa e se alguém retorna sem ajuda. Se só o resumo simples entregar valor, escolher A e reduzir escopo. Se nem isso superar a alternativa atual, reconsiderar a expansão e manter apenas suporte responsável. Se B ganhar repetidamente sem novos falsos aceites, executar o [roadmap](17-product-roadmap.md) por incrementos. Nenhum resultado atual justifica financiar C.
