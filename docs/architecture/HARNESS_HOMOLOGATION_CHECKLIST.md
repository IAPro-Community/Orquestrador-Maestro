# Checklist de homologação por host — Maestro meta-harness

Escopo: homologar capabilities do Maestro em cada host (harness) sem declarar
capacidade sem evidência. Este checklist é a única via para promover uma
capability além de `supported`/`advisory` descritivo. **Doctor, shim, hook
sintético, detecção de binário e configuração de adapter não homologam nada.**

## Regras invioláveis

1. Capability só é `supported` quando existe evidência de evento real no host,
   com versão e superfície registradas, e teste reproduzível.
2. `unverified` é o estado padrão: configuração sem evento real não vira
   `supported`. `unsupported` só é usado onde não há contrato implementado.
3. `goalLifecycle` permanece `unverified` até haver observação real de ciclo de
   vida, dono único de continuação e aceite independente vinculado à revisão.
4. `blockTool` é `unverified` para Claude (contrato PreToolUse opt-in existe,
   mas nenhum evento real de host foi homologado) e `unsupported` nos demais
   hosts; nenhum host pode ser promovido a `supported` sem este checklist.
5. Estado atual do registry: **0 governed**, **0 goal-integrated**. Nenhum
   documento ou relatório pode alterar isso sem este checklist preenchido.
6. `harness capabilities` é descritivo (`claimPolicy: "descriptive-only"`,
   `promotionAllowed: false`) e não é evidência de homologação.
7. Evidência deve citar: host, versão exata, superfície (`cli`/`tui`/`ide`/
   `desktop`/`headless`), data, arquivo/log de teste e resultado observado.
   Nunca inventar custo, tokens, latência ou evento não observado.

## Evidência exigida por capability

| Capability | Estado no schema | Evidência mínima para homologar | Proibido como evidência |
| --- | --- | --- | --- |
| `observeEvents` | `supported` só com adapter saudável e contrato de evento (Codex: sempre `unverified` até evento real — o plugin prova só manifesto) | Evento real do host em `tests/harness-*.test.js`/log, versão+superfície, `kind` correto | Detecção de binário, settings presente, hook sintético, plugin saudável (Codex) |
| `blockTool` | `unsupported` (demais hosts); `unverified` para Claude (PreToolUse opt-in) | Claude: evento real PreToolUse do host bloqueando tool + log; outros: não aplicável (fail-open por design) | Qualquer saída de hook como "bloqueio" sem evento real do host |
| `injectContext` | `advisory` | Log do host mostrando o contexto injetado uma única vez; ausência de duplicação | Render/merge de config, doctor verde |
| `setModel` | `unsupported` | API de mutação de modelo por host, com teste e política de consentimento | Mudança manual de settings |
| `rotateAccount` | `unsupported` | API de rotação de credencial por host, com teste e armazenamento seguro | Troca manual de conta |
| `readUsage` | `unsupported` | Fonte de uso/tokens confiável por host, com unidades declaradas | Estimativa ou custo inventado |
| `resumeSession` | `unsupported` | API de retomada por host, com IDs de sessão e isolamento | Reenvio de prompt |
| `goalLifecycle` | `unverified` | Ciclo real observado, dono único de continuação, aceite independente na revisão exata | `Stop`/idle, texto literal `/goal`, slash command |
| `mcp` | `unsupported`/`unverified` (servidor state standalone existe; host não registrado) | Servidor MCP real do host registrado, com handshake e teste | Declaração em `TOOL_ADAPTERS.json` |
| `hooks` | `supported` só para Claude/Gemini com config verificada | Config do host aprovada pelo operador + evento real disparado | Hook sintético do doctor |
| `plugin` | `supported` só para Codex/OpenCode com adapter saudável | Plugin carregado no host real, versão compatível (`supportsOpenCodeV2`), evento observado | `plugins` array com caminho, SDK instalado |

## Checklist por host

Preencher um bloco por host/versão/superfície. Sem bloco preenchido, o host
permanece no nível atual do registry.

## Preparação por plataforma (2026-12-29)

Scripts preparados a partir do script Linux, com validação **estática**
apenas (`bash -n`; parser do PowerShell onde disponível). Nenhum deles
executou homologação real e nenhum registro abaixo altera o estado do
registry:

| Script | Host alvo | Estado |
| --- | --- | --- |
| `scripts/homologate-linux-claude.sh` | Linux | preparado; evidência só vale quando executado em host alvo |
| `scripts/homologate-macos-claude.sh` | macOS (bash 3.2 nativo; HOME descartável; evidência marca stub vs. claude real) | preparado — **pendente de execução em host alvo** |
| `scripts/homologate-windows-claude.ps1` | Windows (perfil descartável; stub explícito) | preparado — **pendente de execução em host alvo** |

Executar cada script em host alvo preenchendo o template por host abaixo;
casos aprovados via stub contam apenas como evidência de configuração, nunca
de capability. O PoC read-only do Claude Code
(`runtime/integrations/harness/claude-code-poc.js` +
`tests/harness-claude-code-poc.test.js`) segue a mesma regra: contrato
provado em shim não homologa host e não promove o nível do registro.

### Template

```text
Host:            <codex|claude|opencode|gemini|...>
Versão:          <saída exata de --version>
Superfície:      <cli|tui|ide|desktop|headless>
Data:            <AAAA-MM-DD>
Operador:        <id local, sem credencial>
Capabilities:
  - observeEvents:    [ ] pass  [ ] fail  evidência: <arquivo/log>
  - blockTool:        [ ] não aplicável (fail-open)  evidência: contrato
  - injectContext:    [ ] pass  [ ] fail  evidência: <log único>
  - setModel:         [ ] não implementado
  - rotateAccount:    [ ] não implementado
  - readUsage:        [ ] não implementado
  - resumeSession:    [ ] não implementado
  - goalLifecycle:    [ ] pass  [ ] fail  evidência: <ciclo real>
  - mcp:              [ ] não implementado / host declara
  - hooks:            [ ] pass  [ ] fail  evidência: <evento do host>
  - plugin:           [ ] pass  [ ] fail  evidência: <carga real>
Nível máximo reivindicável: <portable|governed|goal-integrated>
Promoção permitida: [ ] sim (somente com todas as linhas acima)
```

### Hosts prioritários a homologar

- [ ] `codex` — plugin desktop/headless; `goalLifecycle` bloqueado até evidência real
- [ ] `claude` — hooks opt-in; `goalLifecycle` bloqueado
- [ ] `opencode` — plugin V2; V1 permanece portable
- [ ] `gemini` — hooks opt-in; sem native Goal verificado
- [ ] `antigravity`, `cursor`, `windsurf`, `grok`, `freebuff`, `mimo`, `kimi` — portable até adapter executável + evidência real

## O que não homologa

- `harness doctor` (inclui `syntheticHook`) — testa o helper, não o host.
- `harness status` / `harness capabilities` — descrevem configuração e estado.
- `install`/`update`/`remove`/`rollback` — alteram configuração, não provam comportamento.
- `renderHookConfig`/`editHookConfig` — merge de JSON, não prova execução no host.
- Detecção de binário/`--version` — instalação, não capability.
- Testes sintéticos ou shim — validam contrato, não homologam host real.

## Referências

- Schema e razões: `runtime/integrations/harness/capabilities.js`
- Decisão de posicionamento: `docs/architecture/ADR_0070_META_HARNESS_POSITIONING.md`
- Contrato de eventos e autoridade: `runtime/integrations/harness/contract.js`
- Specs e níveis: `runtime/integrations/harness/registry.js`
- Documento de convivência: `docs/architecture/UNIVERSAL_HARNESS_COEXISTENCE.md`
