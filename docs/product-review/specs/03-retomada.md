# SPEC-03 · Retomar sem herdar autorização

Proposta de piloto para [INIT-06](../backlog/iniciativas.md) e [ADR-R01](../decisions/001-continuidade.md). Uma pessoa interrompe uma tarefa e outra usa ferramenta diferente no mesmo projeto.

**Entrada.** Seleção explícita do trabalho pelo usuário, contexto permitido do projeto, alterações atuais, critérios, verificações registradas e responsável. A consulta é somente leitura. Se não houver uma tarefa inequívoca, pedir seleção. Não escolher a última execução de outro projeto.

**Saída ilustrativa em terminal.**

```text
Objetivo     Rejeitar cadastro com nome vazio
Mudança      form.js e form.test.js
Prova        teste de nome vazio passou antes da última edição de form.js
Pendência    comportamento atual ainda sem verificação
Responsável  execução encerrada, revisão humana pendente
Próximo      conferir o diff e autorizar nova verificação
```

Exibir somente conteúdo permitido, com prévia local antes de qualquer cópia. Não incluir credenciais, caminho absoluto, conversa bruta ou diário operacional. Não iniciar modelo, gravar memória, transferir posse ou aceitar a entrega ao abrir. Se o vínculo entre estado e prova não puder ser demonstrado, dizer que a validade é desconhecida.

**Paridade.** Repetir com um projeto homônimo, outro worktree, alteração sem commit, teste faltante, verificador modificado, recusa de acesso e histórico legado. CLI e cliente devem concordar sobre pendências, sem divulgar o outro escopo. Em EXP-02 comparar com PR e CI contendo a mesma informação. Se a projeção não mudar a decisão ou o esforço, cancelar a implementação.
