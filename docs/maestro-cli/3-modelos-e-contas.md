# 3. Modelos e contas

Para definir papéis em uma única conversa, use [`/orquestrar`](6-orquestrar.md). Para mudar o perfil habitual, abra `/maestro` → **Modelos** com a orquestração desativada.

| Opção | Planeja | Edita | Quando usar |
| --- | --- | --- | --- |
| Econômico | Claude Sonnet | Claude Haiku | Pedidos simples |
| Recomendado | Claude Opus | Claude Haiku | Dia a dia |
| Codex | GPT Astra | GPT Luna | Quem usa só o Codex |
| Com revisor | Claude Opus | Claude Haiku | Mudanças delicadas; o GPT Sol revisa as arriscadas |
| Personalizar | você escolhe | você escolhe | Combinar Claude, Codex, OpenCode e Antigravity |

Quem planeja precisa entender o projeto; quem edita segue um plano pronto. Por isso o Maestro sugere um modelo forte ou mediano para planejar e um mais leve para editar. No primeiro uso, ele configura Opus e Haiku ou, sem Claude utilizável, Astra e Luna. Você ainda pode fixar qualquer combinação em **Personalizar**.

O OpenCode só pode editar. Para planejar ou revisar, escolha outro programa.

O Maestro confirma qual modelo realmente respondeu. Se não conseguir confirmar, descarta o resultado. Ele nunca troca de modelo sozinho.

Para usar Claude, confira em `claude --help` se a sua versão oferece `--restricted`, `--safe-mode` e `--strict-mcp-config`. O Maestro usa essas opções para limitar as ferramentas à cópia do projeto e ignorar permissões extras das configurações locais. Se o Claude recusar uma opção, atualize o CLI antes de repetir a tarefa.

## Contas

Sem configuração, vale o login feito em cada programa. Se você usa o [Nexus](https://github.com/IAPro-Community/nexus), escolha em `/maestro` → **Conta**.

Se a conta ficar sem cota no meio do uso, o Maestro mostra as outras disponíveis. Você escolhe e a mesma tarefa continua. Ele nunca troca de conta sem perguntar, e nunca lê suas credenciais.

## Perfis em arquivo

Um perfil personalizado com o nome de um exemplo aparece no menu com os modelos que você escolheu. O nome `neon-deepseek` é reservado ao perfil integrado. Se já houver um arquivo personalizado com esse nome, escolha outro nome para o arquivo e para o campo `id` antes de selecioná-lo.

As escolhas personalizadas ficam em `~/.orquestrador/profiles/<nome>.json`:

```json
{ "version": 2, "id": "meu",
  "planner":  { "provider": "claude", "model": "claude-opus-5-6", "account": "claude:trabalho" },
  "executor": { "provider": "codex",  "model": "gpt-6-luna" },
  "limits": { "planMaxTurns": 8, "implementMaxTurns": 16, "timeoutMs": 600000 } }
```

Use IDs reais de modelo, não apelidos; no OpenCode, `provedor/modelo`. `account` é opcional e aceita `claude:balance` para o Nexus escolher. IDs que o programa não lista podem ser acrescentados em `~/.orquestrador/models.json`.
