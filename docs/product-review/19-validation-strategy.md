# 19 — O que mudaria o veredito

**North Star proposta para piloto.** Número de projetos participantes que, após uma retomada anterior, voltam em outra semana e concluem pelo menos uma tarefa interrompida com verificação atual e aceite humano. Contar uma vez por projeto por semana, reportando também o total de projetos elegíveis e a proporção. Uma semana é uma janela de observação inicial, a revisar conforme a cadência observada em EXP-01. Não há baseline de retenção.

Um aceite exige critério explícito, prova vinculada ao conteúdo avaliado e escolha do responsável. Uma submissão aceita, um processo com saída zero, uma aprovação de plano e um clique em aplicar não bastam. Só contar transferência entre sessões ou pessoas que declarem a interrupção. Separar uso de ferramenta única, troca voluntária e indisponibilidade de fornecedor.

## Experimentos em ordem de aprendizado

São protocolos propostos. A auditoria não recrutou participantes nem mediu comportamento populacional. Os pilotos começam com consentimento, projeto sintético e registro agregado voluntário, sem coletar conversas ou conteúdo de produção.

| ID e hipótese | Desenho e comparação | Resultado e decisão |
|---|---|---|
| EXP-01 · HYP-M01 | Entrevistar mantenedores, revisores e desistentes. Pedir o último caso de interrupção, o anterior, o que precisaram reconstruir, consequência e alternativa. Verificar sequência com material autorizado. Recrutar fora do círculo do criador. | Se o custo material não aparecer em episódios independentes recorrentes, estreitar segmento ou parar. Registrar frequência por projeto e quantas vezes o fluxo nativo bastou. |
| EXP-02 · HYP-M02 | Comparação cruzada com tarefas equivalentes. A pessoa revisa usando Git, CI e instruções nativas, depois com resumo A e com projeção B simulada. Alternar ordem. Incluir mudança após o teste, teste ausente, prova válida e tarefa somente de leitura. Avaliador sem conhecimento da condição confere decisão com resposta esperada. | Medir acerto e tempo até decidir, repetições desnecessárias e confiança equivocada. Avançar B somente se o ganho for replicado fora da equipe, com esforço menor ou decisões melhores e sem novos falsos aceites. Se A empatar, escolher A. |
| EXP-03 · HYP-M03 | Novos usuários começam no portal. Alternar roteiro atual e protótipo sem escrita global. Pedir instalação delimitada, verificar, interromper e retomar, depois remover. Sem dicas do criador. | Medir abandono por etapa, arquivos esperados versus observados e tempo até primeira decisão correta. Interromper em escrita inesperada. Se o obstáculo for falta de valor, rever a proposta. |
| EXP-04 · HYP-M04 | Mesmas tarefas em sessão clássica e OMP com backend equivalente. Incluir instalação do host, cota esgotada e verificação indisponível. Na visita seguinte deixar a pessoa escolher a interface. | Investir na TUI somente com preferência repetida e ganho após contabilizar configuração e suporte. Registrar teclado, recuperação e custo por aceite. |
| EXP-05 · DEC-03 | Primeiro usar shims. Com autorização e orçamento específicos, avaliar provider real por versão e SO em projeto descartável. Ensaiar encerramento, retomada, efeito incompleto, perda do worker e repetição da chave. | Qualquer efeito duplicado, processo sem controle, aceite falso ou gasto fora da política bloqueia promoção. Manter evidência por SHA. Ensaio curto não certifica execução prolongada. |
| EXP-06 · Sustentabilidade | Outra pessoa tenta instalar, diagnosticar, contribuir com uma correção e restaurar uma versão seguindo apenas documentação pública. Registrar onde dependeu do criador e tempo de suporte. | Antes de adicionar integração, exigir responsável, matriz reproduzível e procedimento de retorno. Se a ajuda pessoal for indispensável, investir em diagnóstico. |

## Medição e proteção

- **Ativação** é a parcela dos participantes que toma a primeira decisão correta sem auxílio entre os que começaram. Cronometrar do primeiro contato ao aceite ou rejeição justificada. Relatar também abandonos e tempo censurado.
- **Resultado** inclui precisão da decisão, taxa de sucesso por jornada iniciada, esforço humano e reuso em semana distinta. Perguntar após a tarefa o que dispensariam e se escolheriam repetir o fluxo. Satisfação declarada é complementar.
- **Proteção** inclui falsa confiança, intervenções, transferência indevida de informação, custos sem origem, cópias abandonadas e falhas de restauração. [Custo por aceite](11-performance-costs.md) inclui tentativas fracassadas.
- **Coleta** usa planilha local consentida com identificadores temporários, condição, sequência, tempos, resultado, motivo e custo se disponível. Nenhuma telemetria nova no produto. Separar técnicos da equipe de participantes externos.
- **Análise** começa por piloto qualitativo e distribuição das diferenças pareadas. Definir o ganho mínimo economicamente relevante a partir do tempo e custo atuais, dimensionar uma confirmação pela variabilidade do piloto e fixar regra antes de abri-la. Reportar perdas, incerteza e casos contrários. Não converter demonstração em meta de mercado.

Base de hipóteses em [02](02-problem-discovery.md). Custos e limites em [11](11-performance-costs.md). A decisão de financiar cada fase está no [roadmap](17-product-roadmap.md).
