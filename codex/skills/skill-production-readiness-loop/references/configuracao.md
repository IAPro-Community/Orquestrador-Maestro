# Exemplos de configuração

Arquivo: `.orquestrador/production-readiness.json`, na raiz do projeto. Campo desconhecido é erro, para que um gate escrito
errado não pareça aprovado. Sem o arquivo, o Maestro detecta o perfil e usa os limites padrão.

O Maestro mantém `.orquestrador/` fora do Git. Para versionar só a configuração, use
`git add -f .orquestrador/production-readiness.json`.

## Aplicação web

```json
{
  "version": 1,
  "profile": "web",
  "objective": "Loja com carrinho, cupom e consulta de pedidos",
  "journeys": ["Montar o carrinho, aplicar cupom e pagar"],
  "businessRules": ["Frete grátis só quando o valor depois do desconto for de R$ 200,00 ou mais"],
  "environments": ["homologação"],
  "gates": {
    "product.critical-journeys": { "command": "npm run test:journeys" },
    "ux.responsive": { "command": "npm run test:ui:responsive" },
    "ux.accessibility": { "command": "npm run test:ui:a11y" },
    "ux.visual": { "command": "npm run test:ui:visual" },
    "operations.rollback": { "external": true, "environment": "homologação" }
  }
}
```

## API com orçamento e modelos restritos

```json
{
  "version": 1,
  "profile": "api",
  "businessRules": ["Um cliente só enxerga os próprios pedidos"],
  "gates": {
    "product.business-rules": { "command": "npm run test:business" },
    "security.access-control": { "command": "npm run test:security" },
    "security.input-validation": { "command": "npm run test:input" }
  },
  "budget": { "maxProviderCalls": 24, "maxDurationMinutes": 120, "maxRounds": 3, "maxCostUSD": 5 },
  "models": { "denied": ["claude/claude-haiku-5-5"], "fallbackProfiles": ["astra-luna"] },
  "review": { "strategy": "different-provider" },
  "security": { "humanApprovalPaths": ["migrations/", "src/billing/"] }
}
```

`models.denied` e `models.allowed` valem também para os perfis de reserva.

## Só auditar um produto existente

```json
{ "version": 1, "profile": "audit", "autonomy": "audit", "budget": { "maxProviderCalls": 8 } }
```

## Comandos de gate

`command` roda sem shell. `&&`, `;`, `|` e redirecionamentos são recusados: ponha a sequência em um script do projeto e use
`npm run nome`. Cada comando começa com os arquivos do commit e as dependências instaladas. O que outro gate gerou, como a
pasta do build, não está lá.

## Campos

| Campo | Para que serve | Padrão |
| --- | --- | --- |
| `profile` | `web`, `desktop`, `mobile`, `api`, `library`, `cli`, `legacy` ou `audit` | detectado |
| `gates.<id>` | `required`, `command`, `external`, `environment`, `timeoutMinutes`, `title`, `role`. Ids novos são aceitos | do perfil |
| `budget` | `maxProviderCalls`, `maxDurationMinutes`, `maxRounds`, `maxCostUSD`, `maxTokens` | 40, 240, 5, sem limite, sem limite |
| `limits` | `maxRoundsWithoutProgress`, `maxAttemptsPerItem`, `maxCallsPerItem` | 2, 2, 8 |
| `severities` | `blocking` impede o `GO`; `fix` entra na fila de correção | critical e high; mais medium |
| `models` | `allowed`, `denied` (`harness/modelo`) e `fallbackProfiles` (perfis salvos) | sem restrição |
| `review.strategy` | `different-model` ou `different-provider` em relação a quem edita | `different-model` |
| `security` | `protectedPaths`, `humanApprovalPaths`, `allowUnsandboxedChecks` | ver guia |
| `autonomy` | `audit`, `supervised` (confirma cada plano) ou `autonomous` | `autonomous` |
| `git.delivery` | só `pending-review`: o resultado espera conferência em uma cópia | `pending-review` |
| `publish` | só `false` | `false` |
| `references` | Conclusões de pesquisa que os agentes podem usar | vazio |
