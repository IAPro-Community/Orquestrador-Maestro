# SPEC-02 · Mostrar o que foi comprovado

[INIT-02](../backlog/iniciativas.md), [EVD-U02](../evidence/ux-terminal.md) e [EVD-E04](../evidence/engenharia.md). Quem revisa precisa decidir se inspeciona, pede outra tentativa ou aplica. Os textos são propostas de apresentação, sem mudança de enumeração pública.

| Situação | Mensagem principal | Ação e proteção |
|---|---|---|
| Submissão aceita sem execução | Aguardando executor | Observar ou cancelar, sem sugerir aplicação |
| Processo encerrado, efeito esperado ausente | Alteração esperada não encontrada | Ver critérios e saída, manter pendente |
| Alteração sem verificador aplicável | Alteração sem verificação | Foco em Ver diff, confirmação informada se política permitir aplicar |
| Teste falhou | Verificação falhou | Exibir critério, impedir aceite automático |
| Prova de outra revisão | Verificação desatualizada | Oferecer nova checagem autorizada |
| Critérios atuais satisfeitos | Verificado, aguardando sua decisão | Inspecionar, aplicar ou descartar explicitamente |
| Cota insuficiente | Limite do provedor atingido | Preservar pendência e orientar nova tentativa autorizada, sem trocar conta |
| Reversão indisponível | Desfazer indisponível | Avisar antes se detectável, confirmar após aplicar e não mostrar registro anterior |

Aplicar continua condicionado a escopo, política vigente e ausência de conflito com edição posterior. Uma falha de registro após mudança deve dizer que a alteração já foi aplicada. Uma tarefa somente de leitura pode concluir sem diff se seu próprio critério for satisfeito. O roteiro de teste deve comparar mensagens em texto, teclado e estado persistido, inclusive Esc e retomada, mantendo visíveis os códigos técnicos nos detalhes.
