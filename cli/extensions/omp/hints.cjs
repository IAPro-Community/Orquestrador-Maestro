"use strict";
// Plain-language explanation for every code a Maestro session can end with: what happened and what to do.
// {provider} is replaced by the harness of the stage that failed. Kept in one table so the TUI and the
// troubleshooting docs never disagree; tests/omp-hints.test.js checks that every emitted code has an entry.
const HINTS = {
  CLARIFICATION_REQUIRED: ["Uma decisão da tarefa ficou em aberto.", "Responda em até 1000 caracteres, sem incluir segredos."],
  CLARIFICATION_LIMIT: ["O planejador repetiu a pergunta ou esgotou os dois esclarecimentos.", "Reformule o objetivo com o comportamento desejado e um exemplo de aceite."],
  ORCHESTRATION_ROLE_UNSUPPORTED: ["A ferramenta escolhida não oferece as permissões exigidas para este papel.", "Use um perfil compatível. Consulte as funções de cada ferramenta com `orquestrador-maestro orchestrate --discover`."],
  // Setup and project
  PROJECT_ROOT_REQUIRED: ["O Maestro precisa ser aberto na pasta principal do projeto Git.", "Saia, entre na raiz do repositório (onde fica a pasta .git) e rode `maestro-cli` de novo."],
  PROVIDER_NOT_INSTALLED: ["O programa {provider} usado pelo perfil não está instalado.", "Instale o {provider} ou escolha outro perfil com /maestro → Modelos."],
  PROFILE_NOT_FOUND: ["O perfil escolhido não existe mais.", "Escolha outro com /maestro → Modelos."],
  PROFILE_CHANGED: ["Os modelos do perfil mudaram depois da sua confirmação; nada foi executado.", "Envie o pedido de novo e confirme os modelos atuais."],
  PROFILE_INVALID: ["O arquivo do perfil tem um erro.", "Escolha outro com /maestro → Modelos ou corrija o arquivo em ~/.orquestrador/profiles."],
  PROFILE_INCOMPATIBLE: ["Este perfil não é aceito nesta versão.", "Escolha outro com /maestro → Modelos."],
  PROFILE_EXISTS: ["Já existe um perfil com esse nome.", "Use outro nome."],
  MODE_UNSUPPORTED: ["Este modo não executa tarefas.", "Troque com /maestro → Modo → Automático."],
  INVALID_TASK: ["A tarefa está vazia ou longa demais.", "Descreva a tarefa em até 4000 caracteres."],
  BUILD_FILES_INVALID: ["Algum arquivo citado não pode ser alterado (não existe, não está no Git ou é configuração).", "Cite de 1 a 12 arquivos existentes e já commitados."],
  GOAL_LIMITS_INVALID: ["Os limites da correção automática são inválidos.", "Revise os limites do perfil."],
  VERIFICATION_BASELINE_UNSAFE: ["A configuração de testes do projeto não é segura para verificação automática.", "Verifique scripts e configurações de teste do projeto."],
  VERIFICATION_COMMANDS_MISSING: ["O projeto não tem testes para verificar o resultado.", "Adicione um script \"test\" no package.json, ou siga sem testes revisando o diff."],
  // Accounts (Nexus)
  ACCOUNT_AUTH_REQUIRED: ["A conta do Nexus escolhida está sem login.", "Faça login com `nexus accounts login` ou escolha outro perfil com /maestro → Modelos."],
  ACCOUNT_EXHAUSTED: ["A conta escolhida está sem cota.", "Aguarde a cota renovar ou escolha outra conta/perfil com /maestro → Modelos."],
  ACCOUNT_UNAVAILABLE: ["A conta escolhida está indisponível agora.", "Tente de novo em alguns minutos ou escolha outro perfil com /maestro → Modelos."],
  ACCOUNT_NOT_FOUND: ["A conta do perfil não existe no Nexus.", "Veja as contas com /maestro → Conta e ajuste o perfil."],
  ACCOUNT_PROVIDER_MISMATCH: ["A conta do perfil é de outro programa.", "Ajuste o perfil: a conta precisa ser do mesmo harness."],
  ACCOUNT_UNRESOLVED: ["A conta do perfil não pôde ser preparada antes da execução.", "Tente de novo; se repetir, veja /maestro → Conta."],
  NEXUS_NOT_INSTALLED: ["O perfil usa uma conta do Nexus, mas o Nexus não foi encontrado.", "Instale o Nexus ou use um perfil sem conta."],
  // Provider (harness) outcomes
  PROVIDER_AUTH_REQUIRED: ["O login do {provider} expirou ou não foi feito.", "Rode `{provider}` num terminal e faça login, ou escolha um perfil com conta do Nexus (/maestro → Modelos)."],
  PROVIDER_QUOTA_OR_RATE_LIMIT: ["O {provider} recusou por limite de uso ou cota.", "Aguarde alguns minutos ou escolha outro perfil com /maestro → Modelos."],
  PROVIDER_MAX_TURNS: ["O {provider} atingiu o limite máximo de turnos desta etapa.", "Aumente limits.planMaxTurns ou limits.implementMaxTurns no perfil, ou divida o pedido em partes menores."],
  PROVIDER_MODEL_UNAVAILABLE: ["O modelo do perfil não está disponível no {provider}.", "Veja os modelos com /maestro → Modelos e ajuste o perfil."],
  PROVIDER_EXECUTION_FAILED: ["O {provider} terminou com erro.", "Tente de novo; se repetir, rode `maestro-cli doctor`."],
  PROVIDER_REPORTED_ERROR: ["O {provider} informou um erro durante a tarefa.", "Tente de novo; se repetir, rode `maestro-cli doctor`."],
  MODEL_LOCK_MISMATCH: ["O {provider} usou um modelo diferente do pedido, então o resultado foi descartado.", "Confira o modelo do perfil com /maestro → Diagnóstico."],
  MODEL_LOCK_UNVERIFIED: ["Não foi possível confirmar qual modelo o {provider} usou, então o resultado foi descartado.", "Tente de novo; se repetir, escolha outro perfil."],
  MODEL_LOCK_DISPATCH_UNSUPPORTED: ["Este harness não permite confirmar o modelo usado.", "Escolha outro perfil com /maestro → Modelos."],
  PROVIDER_ROLE_UNSUPPORTED: ["O OpenCode só pode ser o executor, e o perfil o usa para planejar ou revisar.", "Escolha outro programa para esse papel em /maestro → Modelos."],
  OPENCODE_PERMISSION_VERSION_UNSUPPORTED: ["Esta versão do OpenCode não é suportada.", "Atualize o OpenCode ou escolha outro perfil."],
  OPENCODE_POLICY_CHANGED: ["O OpenCode alterou as próprias permissões durante a tarefa; o resultado foi descartado.", "Tente de novo."],
  OPENCODE_POLICY_CONFLICT: ["O projeto já tem uma configuração do OpenCode que conflita com a do Maestro.", "Remova o .opencode/opencode.json do projeto ou use outro perfil."],
  // Plan and implementation
  MODEL_USE_NOT_APPROVED: ["Você não autorizou o uso dos modelos.", "Envie a tarefa de novo e confirme."],
  PLAN_INVALID: ["O planejador não devolveu um plano utilizável.", "Tente de novo, descrevendo a tarefa com mais detalhe (cite o arquivo com @caminho)."],
  PLAN_NOT_APPROVED: ["Você não aprovou o plano; nada foi alterado.", "Envie a tarefa de novo com mais detalhes, se quiser outro plano."],
  PLANNER_WRITE_DETECTED: ["O planejador tentou alterar arquivos; o resultado foi descartado.", "Tente de novo ou escolha outro perfil."],
  SESSION_INCOMPLETE: ["O executor deixou de criar arquivos previstos no plano.", "Confira o diagnóstico e replaneje a parte pendente."],
  SESSION_NO_CHANGES: ["O implementador terminou sem alterar nenhum arquivo.", "Tente de novo descrevendo melhor o que mudar, ou escolha outro perfil."],
  SESSION_WORKTREE_CHANGED: ["A cópia isolada da tarefa foi mexida por fora durante a execução; o resultado foi descartado.", "Tente de novo sem alterar a pasta da worktree."],
  SESSION_SCOPE_UNVERIFIED: ["Não foi possível conferir quais arquivos mudaram; o resultado foi descartado.", "Tente de novo; se repetir, rode `maestro-cli doctor`."],
  REVIEWER_WRITE_DETECTED: ["O revisor tentou alterar arquivos; o resultado foi descartado.", "Tente de novo ou escolha outro perfil."],
  SESSION_VERIFIED_EDIT_CHANGED: ["Os arquivos da proposta mudaram durante a verificação.", "Confira se o script de teste altera o código. A proposta foi bloqueada."],
  SESSION_SCOPE_VIOLATION: ["O implementador alterou arquivos fora do plano; o resultado foi descartado.", "Tente de novo; seu projeto não foi alterado."],
  VERIFICATION_FAILED: ["A alteração foi feita, mas os testes do projeto falharam.", "Escolha Tentar corrigir ou explique o que falta."],
  VERIFICATION_DEPENDENCIES_MISSING: ["A alteração foi feita, mas um programa usado pelos testes não foi encontrado.", "Instale as dependências do projeto e tente de novo. A cópia da tarefa usa o node_modules do projeto. Sem bubblewrap, um teste que escreva dentro de um pacote altera a instalação original, e um pacote instalado que dependa de um pacote do próprio repositório não pode ser verificado."],
  REVIEW_CHANGES_REQUESTED: ["O revisor pediu mudanças na alteração.", "Tente de novo incluindo os pontos do revisor na tarefa."],
  REVIEW_INCOMPLETE_DIFF: ["A mudança não cabe inteira na revisão por IA ou contém dados que não podem ser exibidos.", "Divida o pedido em mudanças menores com arquivos de texto."],
  INDEPENDENT_REVIEW_UNAVAILABLE: ["Este projeto exige revisão independente em mudanças de alto risco, e o perfil não tem revisor.", "Escolha um perfil com revisor em /maestro → Modelos e envie o pedido de novo."],
  REVIEW_INVALID: ["O revisor não devolveu uma resposta utilizável.", "Tente de novo."],
  RUN_NOT_COMPLETED: ["A execução não terminou.", "Tente de novo."],
  SESSION_CANCELLED: ["Tarefa cancelada; nada foi alterado no seu projeto.", "Envie a tarefa de novo quando quiser."],
  // Applying the result
  SESSION_GIT_ENV: ["O terminal redireciona o diretório ou o índice do Git.", "Abra a raiz do projeto em outro terminal sem essas variáveis de Git."],
  SESSION_INVALID_PENDING: ["O registro pendente está incompleto ou não corresponde a uma sessão deste projeto.", "Abra /maestro → Registro pendente inválido, ou use orchestrate --review na conversa. Só o registro é retirado; a cópia e a branch ficam."],
  SESSION_STATE_UNSAFE: ["O estado local usa um caminho inseguro.", "Confira se .orquestrador/runtime é uma pasta local do projeto, sem links."],
  APPLY_STALE: ["A proposta, a branch ou o commit mudou desde o início da tarefa. A aplicação foi bloqueada.", "Volte à branch e ao commit de origem ou descarte a proposta e refaça o pedido."],
  APPLY_INCOMPLETE_DIFF: ["Não foi possível exibir o diff completo como texto UTF-8.", "Descarte o resultado ou peça um ajuste menor, apenas com arquivos de texto."],
  APPLY_VERIFICATION_FAILED: ["A verificação falhou. A aplicação foi bloqueada.", "Corrija a alteração ou descarte a proposta."],
  APPLY_REVIEW_REQUIRED: ["Este projeto passou a exigir revisão independente e o resultado não foi revisado. A aplicação foi bloqueada.", "Escolha um perfil com revisor em /maestro → Modelos e peça um ajuste, ou descarte o resultado."],
  APPLY_LOCAL_CHANGES: ["Você alterou os mesmos arquivos enquanto a tarefa rodava, então o resultado não foi aplicado.", "O resultado ficou guardado: /maestro → Resultado pendente. Para usar a sua versão, descarte-o e peça de novo."],
  APPLY_CONFLICT: ["O projeto mudou desde o início da tarefa e a alteração não se encaixa mais.", "Abra /maestro → Resultado pendente, descarte e peça de novo."],
  APPLY_DECLINED: ["Resultado descartado; nada mudou no seu projeto.", "Peça de novo quando quiser."],
  APPLY_NOTHING: ["Não havia alteração para aplicar.", "Nada a fazer."],
  APPLY_FAILED: ["Não foi possível aplicar a alteração. O projeto voltou ao estado anterior.", "Confira se as pastas permitem escrita e se nenhum programa está usando os arquivos. O resultado ficou guardado em /maestro → Resultado pendente."],
  UNDO_FAILED: ["Não foi possível desfazer. O projeto voltou ao estado anterior.", "Confira se as pastas permitem escrita e se nenhum programa está usando os arquivos. Depois tente de novo."],
  RESTORE_FAILED: ["Parte da alteração ficou no projeto e não foi possível voltar atrás sozinho.", "Os arquivos originais estão em .orquestrador/runtime/recovery-*. Copie-os de volta antes de continuar ou descartar."],
  SESSION_BUSY: ["Há outra sessão do Maestro trabalhando neste projeto.", "Termine ou feche a outra sessão e tente de novo."],
  APPLY_PENDING: ["O resultado ficou guardado, ainda sem aplicar.", "Escreva o ajuste, ou abra /maestro → Resultado pendente."],
  PENDING_NOTHING: ["Não há resultado esperando decisão.", "Escreva uma nova tarefa."],
  UNDO_NOTHING: ["Não há alteração do Maestro para desfazer.", "Só a última alteração aplicada pode ser desfeita."],
  UNDO_CONFLICT: ["Os arquivos mudaram depois da aplicação, então não dá para desfazer com segurança.", "Desfaça manualmente ou pelo Git."],
  // Correction cycle
  REPEATED_FAILURE_LIMIT: ["A mesma falha se repetiu, então o Maestro parou de tentar.", "Explique melhor o problema ou use modelos mais fortes em /maestro → Modelos."],
  ITERATION_BUDGET_EXHAUSTED: ["O limite de tentativas acabou sem passar nos testes.", "Veja o diff e explique o que falta, ou use modelos mais fortes."],
  CALL_BUDGET_EXHAUSTED: ["O limite de chamadas ao modelo acabou.", "Divida o pedido em partes menores ou tente de novo."],
  DURATION_BUDGET_EXHAUSTED: ["O tempo limite acabou.", "Divida o pedido em partes menores."],
  CONTINUATION_NOT_APPROVED: ["Você parou as tentativas.", "Escreva um novo pedido quando quiser."],
  CLAUDE_SCOPE_UNSAFE: ["Um arquivo do plano tem um nome que não pode ser liberado com segurança.", "Renomeie o arquivo (sem espaços ou símbolos) ou edite-o manualmente."],
  // Transport
  SESSION_ERROR: ["Erro inesperado no Maestro.", "Tente de novo; se repetir, rode `maestro-cli doctor`."],
  TRANSPORT_FAILURE: ["A comunicação com o Maestro foi interrompida.", "Tente de novo; se repetir, rode `maestro-cli doctor`."]
};

function hint(code, { provider } = {}) {
  const [what, action] = HINTS[code] || HINTS.SESSION_ERROR;
  const name = typeof provider === "string" && /^[a-z]{2,20}$/.test(provider) ? provider : "harness";
  const fill = text => text.replaceAll("{provider}", name);
  return { what: fill(what), action: fill(action) };
}

module.exports = { HINTS, hint };
