# 3. Modelos e contas

`/maestro` → **Modelos**:

| Opção | Planeja | Edita | Quando usar |
| --- | --- | --- | --- |
| Econômico | Claude Haiku | Claude Haiku | Dia a dia |
| Equilibrado | Claude Sonnet | Claude Haiku | Pedidos menos óbvios |
| Com revisor | Claude Opus | Claude Haiku | Mudanças delicadas; o Codex Luna revisa as arriscadas |
| Personalizar | você escolhe | você escolhe | Combinar Claude, Codex, OpenCode e Antigravity |

O Maestro confirma qual modelo realmente respondeu. Se não conseguir confirmar, descarta o resultado. Ele nunca troca de modelo sozinho.

## Contas

Sem configuração, vale o login feito em cada programa. Se você usa o [Nexus](https://github.com/IAPro-Community/nexus), escolha em `/maestro` → **Conta**.

Se a conta ficar sem cota no meio do uso, o Maestro mostra as outras disponíveis. Você escolhe e a mesma tarefa continua. Ele nunca troca de conta sem perguntar, e nunca lê suas credenciais.

## Perfis em arquivo

As escolhas personalizadas ficam em `~/.orquestrador/profiles/<nome>.json`:

```json
{ "version": 2, "id": "meu",
  "planner":  { "provider": "claude", "model": "claude-sonnet-5-5", "account": "claude:trabalho" },
  "executor": { "provider": "codex",  "model": "gpt-6-luna" },
  "limits": { "planMaxTurns": 8, "implementMaxTurns": 16, "timeoutMs": 600000 } }
```

Use IDs reais de modelo, não apelidos; no OpenCode, `provedor/modelo`. `account` é opcional e aceita `claude:balance` para o Nexus escolher. IDs que o programa não lista podem ser acrescentados em `~/.orquestrador/models.json`.
