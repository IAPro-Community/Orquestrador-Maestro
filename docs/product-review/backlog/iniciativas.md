# Fichas para execução futura

Prioridade, esforço e dependências na [ordem de execução](../17-product-roadmap.md). Toda entrega exige testes focados, validação pública, revisão do diff e evidência no SHA. Não publicar automaticamente. Indicadores são propostas, sem valores observados de adoção.

## INIT-01 · P0 · G · Recuperar sem repetir

- **Problema e objetivo.** [FND-E06](../09-security-audit.md). Um worker pode morrer e deixar o fornecedor escrevendo. Evitar novo escritor e falsa entrega.
- **Mudança.** Em runtime/runs, providers e resolution, separar autoridade, processo e efeito observado. Suspender novas escritas no escopo incerto, indicar reconciliação e conservar recibo. Seguir [ADR-R02](../decisions/002-execucao.md). Excluir serviço novo e retry cego, que repetiria efeitos.
- **Aceite e teste.** Exercitar saída zero sem arquivo obrigatório, processo ativo após perda de posse, repetição da chave e reinício com dois clientes. Um único efeito permitido, nenhuma entrega aprovada sem critério. Rodar primeiro com simulador, exigir EXP-05 para promoção real.
- **Risco e volta.** Quarentena longa. Voltar ao modo supervisionado e preservar a fila sem reenvio. Contar processos sem dono, repetições e falsos aceites.

## INIT-02 · P1 · M · Decisão de aplicação

- **Problema e objetivo.** [FND-U02 e U05](../06-ux-ui-audit.md), [FND-E04](../09-security-audit.md). Informar limites da alteração antes da escolha.
- **Mudança.** Usar [SPEC-02](../specs/02-resultado.md) na sessão, extensão OMP e apply-result. Excluir novo editor e aprovação automática. Trocar somente a cor não resolve ambiguidade em terminal.
- **Aceite e teste.** Fixture sem testes, cota esgotada, falha ao salvar reversão e arquivo editado pelo usuário. Ver diff como padrão, aviso antes de risco conhecido, feedback após falha de gravação, nenhum undo antigo anunciado. Conferir texto e teclas via tmux.
- **Risco e volta.** Incompatibilidade com consumidor de saída. Preservar contrato e voltar à revisão manual sem oferecer desfazer incerto. Medir aceites incorretos e sucesso de recuperação.

## INIT-03 · P0 · M · Publicar documentação que funciona

- **Problema e objetivo.** [EVD-U04](../evidence/ux-web.md) e [EVD-E05](../09-security-audit.md). Restaurar build e reduzir exposição da cadeia web.
- **Mudança.** Primeiro escapar texto MDX da linha 106 de OMP_CLI_VALIDATION_PLAN e resolver o slug compartilhado entre PRODUCT e README no índice do site. Em entrega separada revisar as cadeias de dependência de site/package-lock.json com versões compatíveis e avisos atuais. Excluir mudanças no runtime, supressão de avisos e atualização forçada indiscriminada.
- **Aceite e teste.** Instalação limpa, build de produção, inventário de rotas sem colisão, abrir ambos os resultados da busca e comparar auditoria npm por cadeia com a anterior. Pendência alta exige triagem documentada antes de publicação. Sem links internos quebrados.
- **Risco e volta.** Links externos antigos. Preservar URL canônica, redirecionar alias e reverter índice e lockfile de forma independente. Medir rotas inválidas e avisos pendentes.

## INIT-04 · P1 · G · Primeiro uso previsível

- **Problema e objetivo.** [EVD-B02](../evidence/baseline.md), [FND-B03](../evidence/roteamento.md), FND-U01 e U03. Permitir experimentar sem instalar integrações inesperadas.
- **Mudança.** Dividir [SPEC-01](../specs/01-primeiro-uso.md) em três entregas independentes. Corrigir guia por versão, alinhar plano de instalação e escopo de remoção, separar arquivos gerados de contexto intencional no planner. Excluir remoção de perfis existentes. Ignorar DEV inteiro oculta tarefas legítimas.
- **Aceite e teste.** Comparar prévia e mudanças reais em home vazio e personalizado, com e sem TTY, Windows, Linux e macOS. Exercitar reinstalação, interrupção, rollback e conflito. Confirmar o mesmo nível da tarefa antes e depois do init e sinal aumentado em onze fontes humanas.
- **Risco e volta.** Scripts dependem do padrão amplo. Dar caminho explícito de compatibilidade, reverter por etapa, restaurar apenas arquivos geridos. Medir divergência de arquivos e tempo até primeira decisão correta.

## INIT-05 · P1 · P · Descobrir demanda

- **Problema e objetivo.** [HYP-M01 e HYP-M02](../02-problem-discovery.md). Descobrir se a retomada muda uma decisão relevante.
- **Mudança.** Pesquisa com mantenedores e revisores via EXP-01 e EXP-02, roteiro e fixtures em ambiente consentido. Excluir recrutamento automático, telemetria obrigatória e codificação do produto. Intenção de compra declarada isoladamente não prediz retorno.
- **Aceite e teste.** Registrar episódio, alternativa, consequência, escolha posterior e contraexemplos anonimizados por segmento. Segundo avaliador confere critérios cegamente. Decidir continuar ou interromper antes de implementar INIT-06.
- **Risco e volta.** Viés da comunidade. Incluir quem abandonou ou não usa Maestro. Encerrar piloto e descartar material identificável. Medir recorrência observada e diferença de esforço.

## INIT-06 · P2 · M · Retomada portátil

- **Problema e objetivo.** [FND-M03](../03-market-research.md) e HYP-M02. Levar uma decisão confiável a outro consumidor.
- **Mudança.** Após INIT-05 favorável, aplicar [SPEC-03](../specs/03-retomada.md) em application, context e resolution usando dados existentes. Excluir sincronização externa e novo banco. Replicar o planner no cliente criaria duas decisões.
- **Aceite e teste.** Comparar CLI e cliente em dois worktrees, mudar um arquivo após o teste e usar registro legado. Indicar prova vencida ou desconhecida, sem misturar projetos, acionar provider ou transferir autorização.
- **Risco e volta.** Vazamento e interpretação excessiva. Desativar projeção, manter registros originais. Medir retomadas corretas, informação indevida e reexecuções evitáveis.

## INIT-07 · P1 · P · Consentimento inequívoco

- **Problema e objetivo.** [FND-E07](../09-security-audit.md). Uma configuração parcial não deve habilitar coleta.
- **Mudança.** Em cli/commands/ops exigir escolha booleana positiva vigente antes de enviar. Não acrescentar eventos ou inferir aceite de versões antigas.
- **Aceite e teste.** Coletor simulado local, chave e destino sintéticos. Ausente, falso, versão anterior, desabilitação por ambiente e desativação posterior mantêm zero envios. Consentimento atual envia somente campos permitidos.
- **Risco e volta.** Queda de cobertura histórica. Em dúvida, desabilitar transporte, preservar preferências e solicitar nova escolha. Medir envios sem consentimento em teste.

## INIT-08 · P2 · G · Separar decisão e efeitos

- **Problema e objetivo.** [FND-E01, E03, E08](../08-code-quality-audit.md). Reduzir o risco de alterar o executor.
- **Mudança.** Seguir [plano técnico](../18-refactoring-plan.md) após caracterizar INIT-01. Uma extração por vez na aplicação, depois hooks. Excluir serviço distribuído e troca de stack. Reescrever perderia evidência comparável.
- **Aceite e teste.** Mesma sequência de eventos, ordens de chamada, saída pública e efeitos para fixtures antigas, divergência apenas em comportamento corrigido e documentado. Proibir segunda execução real durante comparação.
- **Risco e volta.** Alterar ordem de gravação. Reverter extração isolada mantendo os testes. Medir divergências de contrato e regressões por mudança.

## INIT-09 · P2 · M · Detalhe acessível

- **Problema e objetivo.** [FND-U06 e U07](../06-ux-ui-audit.md). Tornar resultado de seleção perceptível e navegável.
- **Mudança.** Em site/src, aproximar detalhe da seleção em tela estreita, encaminhar foco com retorno, limpar detalhe sem resultados e ajustar contraste e foco de regiões roláveis. Evitar modal obrigatório e redesenho global.
- **Aceite e teste.** Playwright em 320, 390 e 1440 px, somente teclado, zoom e axe. A primeira informação do detalhe fica visível ou alcançável pelo foco, filtros não deixam seleção inválida e texto comum atinge contraste 4,5 para 1.
- **Risco e volta.** Perda da posição de leitura. Voltar ao layout anterior mantendo links diretos. Medir ações até identificar a skill e regressões automáticas.

## INIT-10 · P3 · M · Explicar limites de roteamento

- **Problema e objetivo.** [FND-U08](../06-ux-ui-audit.md) e EVD-B03. Separar resultado demonstrativo de uma recomendação local.
- **Mudança.** Após INIT-04 criar corpus de frases reais consentidas e casos sintéticos no simulador e planner. Expor versão, confiança e alternativa quando faltar sinal. Excluir nova inferência por IA e equivalência forçada entre v2 e v3.
- **Aceite e teste.** Rodar paridade v2, registrar diferenças v3 por contexto, incluir busca vazia, cadastro, teste de login e alias explícito. Nenhuma recomendação de baixa confiança inicia ação.
- **Risco e volta.** Sobreajuste. Reservar conjunto independente e reverter regras mantendo explicações. Medir discordância com revisão humana.

## INIT-11 · P3 · P · Limites operacionais

- **Problema e objetivo.** [EVD-P02](../11-performance-costs.md). Determinar se há pressão real sobre JSON e manutenção.
- **Mudança.** Após EXP-06 medir store, tempo de suporte e compatibilidade em máquina dedicada e dados sintéticos. Evitar migração preventiva ou exclusão automática de registros.
- **Aceite e teste.** Repetir leituras, gravações, concorrência e recuperação por escala em disco, registrar dispersão e contenção. Comparar limite aceitável declarado pelos participantes antes de escolher tecnologia.
- **Risco e volta.** Amostra artificial. Descartar fixtures e manter formato. Medir tempo de espera e crescimento por tarefa.

## INIT-12 · P4 · G · Escolher o que expandir

- **Problema e objetivo.** [HYP-M04](../02-problem-discovery.md), [DEC-03](../decisions/002-execucao.md). Identificar se vale manter outro host ou oferecer execução prolongada.
- **Mudança.** EXP-04 avalia TUI e EXP-05 avalia worker separadamente. Excluir expansão automática para toda plataforma. Um resultado positivo em uma frente não habilita a outra.
- **Aceite e teste.** Documentar decisão por operação, versão, SO e provider. Exigir retorno voluntário à TUI ou recuperação supervisionada comprovada no caso correspondente. Sem custo conhecido, sem execução desassistida.
- **Risco e volta.** Dependência de host e orçamento. Permanecer em CLI clássica e execução supervisionada. Medir retorno, custo por aceite e efeitos órfãos.

## INIT-00 · P0 · M · Restaurar a atualização de ponta a ponta

- **Problema e objetivo.** [EVD-B04](../evidence/rollback.md). Consumir com segurança os relatórios gerados pelo instalador completo e dar saída para quem já tem backup recusado.
- **Mudança.** Em sync-managed-skill e scripts de sincronização, localizar a segunda emissão e produzir uma operação canônica por destino e skill. Em readNativeRollbackPlan avaliar compatibilidade de relatórios antigos apenas quando as entradas forem inteiramente equivalentes, sem efeitos concorrentes. Manter a recusa de qualquer divergência e as demais validações. Excluir edição do original e escolha arbitrária de uma das operações.
- **Aceite e teste.** Rodar instalação, update sem mudança, verify e rollback em home temporário com perfis reais da fixture. Repetir com versão anterior, customização e operação contraditória. Conferir conteúdo e estado antes e depois, retenção do backup, recusa segura do conflito e nova verificação. Repetir em cada SO suportado.
- **Risco e volta.** Restauração incorreta de personalizações. Separar correção do produtor e compatibilidade do leitor. Em caso de regressão, impedir nova atualização, manter a recusa e conservar as cópias para recuperação assistida. Medir restaurações válidas e diferenças em arquivos humanos.
