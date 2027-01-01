# Guia de instalação

Instale o Maestro no seu usuário e passe a usar o mesmo processo em ferramentas de IA compatíveis. A instalação não inclui modelos, logins ou credenciais: ela prepara regras, skills e pontos de entrada.

## Caminho mais curto

Com Node.js 20.19 ou superior:

```bash
npm install -g @iapro/orquestrador-maestro-cli@latest
orquestrador-maestro install
orquestrador-maestro verify
```

A versão estável é a 1.3.1, no canal npm `latest`. A 1.5.0-rc.2 é uma versão de teste, no canal `next`. Veja [o que muda e como experimentar](releases/v1.5.0.md). A linha 0.x permanece no histórico; pré-releases continuam identificadas por seus canais próprios. As versões `1.2.1`, `1.2.0` e `1.2.0-rc.4` seguem publicadas e imutáveis. A branch canônica de desenvolvimento e publicação é `main`; `v1` permanece como referência de compatibilidade da linha 1.x.

Precisa de Windows, Linux/macOS, clone, bootstrap, dry-run ou rollback? Continue neste guia. Depois de instalar, use o [guia operacional para IAs](ai-agent-operating-guide.md).

## Pré-Requisitos

- Windows com PowerShell ou Linux/macOS com Bash.
- Git instalado para clonar o repositório.
- Codex, Claude, Gemini, Grok CLI, MiMo Code, Kimi Code, Cursor, OpenCode, Windsurf ou Antigravity são opcionais. O instalador prepara as pastas e os arquivos; cada ferramenta continua responsável pelo próprio login, runtime e credenciais.
- Usando o **ChatGPT desktop (modo Codex)**? As skills já são instaladas no diretório compartilhado com o Codex CLI, mas existe uma armadilha de `CODEX_HOME` que as invisibiliza sem erro. Veja [ChatGPT desktop e o Maestro](chatgpt-desktop.md).

## Instalação Completa Recomendada

Para ver o plano antes de alterar qualquer arquivo:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -DryRun
```

Linux/macOS:

```bash
bash install.sh --dry-run
```

### Windows

```powershell
git clone --branch main https://github.com/IAPro-Community/Orquestrador-Maestro.git
cd Orquestrador-Maestro
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

### Linux/macOS

```bash
git clone --branch main https://github.com/IAPro-Community/Orquestrador-Maestro.git
cd Orquestrador-Maestro
bash install.sh
```

O instalador usa o home do usuário que executa o comando:

```text
Windows: %USERPROFILE%
Linux/macOS: $HOME
```

Em uma máquina de exemplo, se o usuário for `maria`, os destinos ficam abaixo do home dela. Se o usuário for `joao`, ficam abaixo do home dele.

## Atualizar Uma Instalação Existente

Pelo npm, inclusive para migrar da linha 0.x ou de alpha/beta para a versão estável:

```bash
npm install -g @iapro/orquestrador-maestro-cli@latest --prefer-online
orquestrador-maestro update
orquestrador-maestro verify
orquestrador-maestro version --check
```

Depois dessa migração, atualizações estáveis podem usar apenas `orquestrador-maestro update`, seguido de `verify`. A instalação faz backup dos arquivos existentes antes de reaplicar o snapshot; projetos e credenciais das ferramentas permanecem fora do pacote.

Pelo clone, com o diretório de trabalho limpo:

```bash
git fetch origin --tags
git switch main
git pull --ff-only origin main
```

`main` é a linha de desenvolvimento e pode estar à frente da versão publicada. Para reproduzir uma versão estável, use a tag dela, por exemplo `git switch --detach v1.3.1`. A branch `v1` está congelada e não recebe correções.

No Linux/macOS, reaplique e verifique:

```bash
bash install.sh --non-interactive
node bin/orquestrador-maestro.js verify
```

No Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -NonInteractive
node .\bin\orquestrador-maestro.js verify
```

`--non-interactive` aplica os perfis detectados e registra a seleção para o verificador. Use `--all-targets` (Windows: `-AllTargets`) se quiser todos os perfis. Quando houver alterações locais no clone, preserve-as antes de trocar a branch; `--ff-only` evita um merge automático.

## Integração opt-in com harnesses

O Maestro pode gravar hooks consultivos e o plugin do OpenCode V2 nas configurações das ferramentas. A integração é **opt-in**: nada é escrito sem pedido explícito, e a confiança do hook continua sendo controlada pela própria ferramenta.

```bash
orquestrador-maestro harness status
orquestrador-maestro harness install claude --dry-run
orquestrador-maestro harness install claude
orquestrador-maestro harness doctor
orquestrador-maestro harness remove claude
orquestrador-maestro harness rollback claude
```

`install` e `update` mesclam apenas os grupos gerados, preservando as demais configurações e os hooks do usuário; uma segunda execução resulta em `unchanged`. `--dry-run` mostra o que mudaria sem gravar arquivo nem backup. `remove` remove apenas os grupos gerados, e `rollback` restaura o conteúdo anterior registrado no backup da integração.

Para aplicar a mesma mesclagem em todas as ferramentas detectadas durante a instalação:

```bash
orquestrador-maestro install --with-harness-hooks
```

Use `--only codex,claude` para limitar o conjunto e `--dry-run` para manter todo o fluxo somente leitura.

O conteúdo anterior dos arquivos de configuração fica em `~/.maestro-harness-backups` (diretório privado, modo 0700), fora de `~/.orquestrador` porque o instalador copia essa raiz para `~/.orquestrador-public-backups` e o conteúdo anterior pode conter credenciais.

Depois de instalar, aprove (ou recuse) o hook na própria ferramenta. Um `harness doctor` verde confirma a configuração e o helper, não a execução real do host. Limites e níveis de autoridade: [Universal harness coexistence](architecture/UNIVERSAL_HARNESS_COEXISTENCE.md).

## Pastas Instaladas

| Destino | Função |
|---|---|
| `%USERPROFILE%\.orquestrador` | Núcleo do Orquestrador: regras, maestro, hooks, roteadores, scripts, skills canônicas e bibliotecas offload (`.orquestrador-maestro` é a raiz legada) |
| `%USERPROFILE%\AGENTS.md` | Contrato global lido pelas IAs antes de trabalhar em projetos |
| `%USERPROFILE%\.codex\skills` | Conjunto nativo enxuto do Codex: skills canônicas, workflows OMX essenciais e `.system` |
| `%USERPROFILE%\.codex\agents` | Agentes nativos do Codex |
| `%USERPROFILE%\.codex\prompts` | Prompts dos agentes do Codex |
| `%USERPROFILE%\.agents\skills` | Espelho compatível mínimo com skills canônicas |
| `%USERPROFILE%\.agents\skills\orquestrador-maestro` | Skill compartilhada lida pelo Freebuff e por clientes compatíveis |
| `%USERPROFILE%\.claude\skills` | Raiz nativa mínima para Claude/Claude Code |
| `%USERPROFILE%\.opencode\skills` | Raiz nativa mínima para OpenCode |
| `%USERPROFILE%\.cursor\skills` | Raiz nativa mínima para Cursor |
| `%USERPROFILE%\.gemini\skills` | Raiz nativa mínima para Gemini |
| `%USERPROFILE%\.windsurf\skills` | Raiz nativa mínima para Windsurf |
| `%USERPROFILE%\.antigravity-skills\skills` | Raiz nativa mínima para compatibilidade adicional |
| `%USERPROFILE%\.orquestrador\skill-library\community-skills` | Fonte comunitária distribuída; o registro público deduplica seus IDs |
| `%USERPROFILE%\.orquestrador\skill-library\codex-skills` | Fonte OMX/Codex distribuída; o registro público deduplica seus IDs |
| `%USERPROFILE%\.orquestrador\skill-library\disabled-native` | Com `--prune` explícito, as skills extras vão para a quarentena do usuário, mesmo ao usar o sincronizador do pacote antes da instalação do núcleo. `sync --apply` preserva essas skills por padrão. |
| `%USERPROFILE%\.orquestrador\SKILLS_DISCOVERY.json` | Inventário atualizado do catálogo público instalado, deduplicado por ID |
| `%USERPROFILE%\.ai-standards` | Standards portáteis usados pelo Antigravity |
| `%USERPROFILE%\.opencode` | Hooks e perfil textual do OpenCode |
| `%USERPROFILE%\.claude` | Prompt e orientação textual do Claude; não implica hooks executáveis registrados |
| `%USERPROFILE%\.cursor` | Hooks do Cursor |
| `%USERPROFILE%\.gemini` | Hooks do Gemini |
| `%USERPROFILE%\.windsurf` | Hooks do Windsurf |
| `%USERPROFILE%\.config\opencode` | `AGENTS.md` e `opencode.json` globais para OpenCode |
| `%USERPROFILE%\.claude\CLAUDE.md` | Memória global do Claude Code apontando para o Orquestrador |
| `%USERPROFILE%\.cursor\rules\orquestrador-maestro.mdc` | Regra local do Cursor para ativar o Orquestrador |
| `%USERPROFILE%\.cursor\commands\maestro.md` | Comando `/maestro` para reidratar o contexto ativo |
| `%USERPROFILE%\.gemini\GEMINI.md` | Contexto global do Gemini CLI |
| `%USERPROFILE%\.codeium\windsurf\memories\global_rules.md` | Regras globais do Windsurf/Cascade |
| `%USERPROFILE%\antigravity-rules.json` | Regras globais do Antigravity apontando para Orquestrador e AI standards |
| `%USERPROFILE%\.antigravity\antigravity.json` | Configuração de integração Antigravity + Orquestrador |
| `%USERPROFILE%\.antigravity\settings.json` | Configuração portável do Antigravity |
| `%USERPROFILE%\.maestro-harness-backups` | Backups privados do conteúdo anterior das configurações dos harnesses (criado somente pela integração opt-in) |

No Linux/macOS, os destinos equivalentes usam `$HOME` e `/`, por exemplo `$HOME/.orquestrador` (ou legado `$HOME/.orquestrador-maestro`), `$HOME/AGENTS.md`, `$HOME/.codex/skills`, `$HOME/.config/opencode` e `$HOME/.ai-standards`.

O pacote publicado inclui o catálogo público versionado em `skill-library/PUBLIC_SKILLS_MANIFEST.json`. A instalação também atualiza `SKILLS_DISCOVERY.json` a partir das árvores distribuídas pelo pacote. A contagem `invokableSkills` é deduplicada por ID; caches de plugins, `.tmp` e versões instaladas em outras ferramentas não entram no catálogo público.

O manifesto canônico (`SKILLS_MANIFEST.json`) continua contando somente skills mantidas e validadas pelo roteador. O manifesto público separado informa o total compartilhável, as cópias sombreadas e os IDs com conteúdo conflitante. Nenhuma skill deve ser considerada disponível apenas porque existe no cache local de uma máquina.

Para usar o Freebuff, consulte o [guia de integração específico](freebuff-integration.md). O instalador mantém a integração após reinícios porque não depende de um processo residente: o contrato global e as skills ficam no home do usuário e são relidos quando o Freebuff é aberto.

## Backups

O instalador principal usa backup automático. Quando encontra arquivos ou pastas existentes, ele salva cópias em:

```text
Windows: %USERPROFILE%\.orquestrador-public-backups\YYYYMMDD-HHMMSS-PID
Linux/macOS: $HOME/.orquestrador-public-backups/YYYYMMDD-HHMMSS-PID
```

Depois aplica a instalação como merge incremental: arquivos e skills desconhecidos (do usuário) são sempre preservados; somente arquivos antes gerenciados e ausentes no novo snapshot são removidos (tombstones via `MANAGED_FILES.json`). Para voltar atrás: `orquestrador-maestro rollback --list` e `orquestrador-maestro rollback [--to STAMP]`.

Escolha pelo identificador da atualização que deseja desfazer. O primeiro item da listagem pode ser o mais antigo. Depois do rollback, rode `orquestrador-maestro verify`. O sincronizador Unix desta versão evita duplicar skills obrigatórias no relatório. A partir da 1.5.0, o rollback também aceita relatórios antigos que repetem a mesma skill, desde que a repetição seja `unchanged`, do mesmo programa e com os mesmos hashes. Se as entradas repetidas divergirem, a mensagem “skill duplicada no relatório” continua e o rollback é recusado. Nesse caso, preserve o backup original e use outro ponto de restauração válido, se disponível.

`uninstall` só remove uma skill instalada pelo Maestro que continua igual à instalada. Skills editadas, personalizadas ou de outra origem ficam no lugar e são listadas; `uninstall --dry-run` mostra essa lista antes. O `AGENTS.md` do diretório do usuário só é removido se continuar igual ao instalado. Um `rollback` para o backup criado pelo `uninstall` devolve as skills removidas.

A integração opt-in de harnesses mantém backups separados em `~/.maestro-harness-backups`, fora da árvore pública acima, porque o conteúdo anterior das configurações do host pode conter credenciais. O rollback desses arquivos usa `orquestrador-maestro harness rollback <claude|gemini|opencode>`.

## Verificação

Rode:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-install.ps1
```

No Linux/macOS:

```bash
bash scripts/verify-install.sh
```

Resultado esperado:

```text
Install verification passed.
```

O comando também mostra contagens de skills, agentes e prompts instalados. Para conferir o inventário completo após instalar ou atualizar, leia `%USERPROFILE%\.orquestrador\SKILLS_DISCOVERY.json` ou rode `orquestrador-maestro skills list`.

## Instalações Alternativas

Todas as flags estão detalhadas em [installer-options.md](installer-options.md).

Só núcleo Orquestrador:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -CoreOnly
```

Linux/macOS:

```bash
bash install.sh --core-only
```

Completo sem hooks/perfis de ferramentas:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -NoToolProfiles
```

Linux/macOS:

```bash
bash install.sh --no-tool-profiles
```

Completo sem forçar substituição de `.orquestrador` e `AGENTS.md` existentes:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -NoForce
```

Linux/macOS:

```bash
bash install.sh --no-force
```

Teste em home temporário:

```powershell
$tempHome = Join-Path $env:TEMP "orquestrador-test-home"
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -HomePath $tempHome
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-install.ps1 -HomePath $tempHome
```

Linux/macOS:

```bash
bash install.sh --home-path /tmp/orquestrador-test-home
bash scripts/verify-install.sh --home-path /tmp/orquestrador-test-home
```

## Depois De Instalar

Abra uma IA ou ferramenta compatível em qualquer projeto e peça:

```text
Leia o AGENTS.md do meu usuário, depois leia o AGENTS.md deste projeto se existir, e a pasta DEV deste projeto se existir.
Use o Orquestrador Maestro, escolha a skill correta e resolva a tarefa com verificação.
```

Quando o projeto tiver `DEV/`, essa pasta é tratada como documentação operacional local. A IA deve começar pelos arquivos curtos de controle: `DEV/README.md` ou `DEV/INDEX.md`, depois `DEV/HANDOFF.md`, `DEV/CONTEXT.md` e `DEV/SPECS/ACTIVE.md`. Só depois ela deve abrir os documentos específicos da tarefa.

Essa recuperação é regida pelo contrato compartilhado em `%USERPROFILE%\.orquestrador\PERSISTENCE.md` (ou `$HOME/.orquestrador/PERSISTENCE.md`). O histórico da conversa e memórias específicas de uma ferramenta são apenas auxiliares: ao encerrar uma sessão, trocar de software ou entregar o trabalho, a IA deve registrar o estado em `DEV/WORKLOG.md`, `DEV/VERIFY.md` e `DEV/HANDOFF.md`.

Para criar a estrutura `DEV/` em um projeto:

```bash
orquestrador-maestro init-dev --project-path /caminho/do/projeto
```

Ou pelo script local:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\init-project-dev.ps1 -ProjectPath "C:\caminho\do\projeto"
```

No Linux/macOS:

```bash
bash scripts/init-project-dev.sh --project-path /caminho/do/projeto
```

Depois de instalado, o mesmo helper também fica disponível no usuário:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.orquestrador\bin\init-project-dev.ps1" -ProjectPath "C:\caminho\do\projeto"
```

No Linux/macOS:

```bash
bash "$HOME/.orquestrador/bin/init-project-dev.sh" --project-path /caminho/do/projeto
```

O script cria `DEV/README.md`, `DEV/INDEX.md`, `DEV/HANDOFF.md`, `DEV/CONTEXT.md`, `DEV/SPECS/ACTIVE.md`, `DEV/WORKLOG.md`, `DEV/VERIFY.md` e subpastas como `ADR/`, `API/`, `DATABASE/`, `RUNBOOKS/`, `TASKS/`, `RESEARCH/`, `HANDOFFS/`, `LOGS/`, `SQL/`, `ARCH/`, `WORKFLOWS/`, `TESTS/`, `DOCUMENTATION/` e `BACKLOG/`, sem sobrescrever arquivos existentes.

Para manter o contexto enxuto ao longo do projeto:

```bash
orquestrador-maestro check-dev-gates --project-path /caminho/do/projeto --max-entries 12 --strict
orquestrador-maestro compact-worklog --project-path /caminho/do/projeto --keep 12
```

O instalador também grava pontos globais de entrada para ferramentas que suportam arquivos de regra ou memória:

- Codex: `%USERPROFILE%\AGENTS.md` e `%USERPROFILE%\.codex\AGENTS.md`.
- OpenCode: `%USERPROFILE%\.config\opencode\AGENTS.md` e `%USERPROFILE%\.config\opencode\opencode.json`.
- Claude Code: `%USERPROFILE%\.claude\CLAUDE.md`.
- Gemini CLI: `%USERPROFILE%\.gemini\GEMINI.md`.
- Cursor: `%USERPROFILE%\.cursor\rules\orquestrador-maestro.mdc`, `%USERPROFILE%\.cursor\AGENTS.md` e `%USERPROFILE%\.cursor\commands\maestro.md` (`/maestro`).
- Windsurf/Cascade: `%USERPROFILE%\.codeium\windsurf\memories\global_rules.md`.
- Antigravity: `%USERPROFILE%\antigravity-rules.json`, `%USERPROFILE%\.antigravity\antigravity.json`, `%USERPROFILE%\.antigravity\settings.json` e `%USERPROFILE%\.ai-standards`.

No Linux/macOS, esses pontos usam `$HOME`, como `$HOME/AGENTS.md`, `$HOME/.config/opencode/opencode.json`, `$HOME/.claude/CLAUDE.md`, `$HOME/.cursor/AGENTS.md`, `$HOME/.gemini/GEMINI.md`, `$HOME/.codeium/windsurf/memories/global_rules.md` e `$HOME/.ai-standards`.

Se uma versão da ferramenta usar regras globais em nuvem ou apenas pela interface, copie o conteúdo de `%USERPROFILE%\AGENTS.md` no Windows ou `$HOME/AGENTS.md` no Linux/macOS para a regra global do usuário nessa interface.

## Troubleshooting

Se o PowerShell bloquear execução de script, use sempre:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

Se a instalação parecer incompleta, rode:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-install.ps1
```

No Linux/macOS:

```bash
bash scripts/verify-install.sh
```

Se quiser voltar uma instalação anterior, procure o backup mais recente em:

```text
Windows: %USERPROFILE%\.orquestrador-public-backups
Linux/macOS: $HOME/.orquestrador-public-backups
```

Este repo não instala credenciais, tokens, logins ou chaves de API. Configure esses itens diretamente em cada ferramenta.

## Diagnóstico de instalação no Linux e macOS

Se o npm global retornar `EACCES` ou `EPERM`, use um gerenciador Node instalado
no próprio usuário (por exemplo nvm) ou, para um Node de sistema, um prefixo
gravável. Não use sudo para instalar ou atualizar o Maestro no home pessoal.

```bash
npm config get prefix
mkdir -p "$HOME/.npm-global"
npm config set prefix "$HOME/.npm-global"
export PATH="$HOME/.npm-global/bin:$PATH"
npm install -g @iapro/orquestrador-maestro-cli@latest
orquestrador-maestro version
```

Persista o export de PATH no arquivo de inicialização do seu shell. Não
configure um prefixo fixo se o gerenciador Node já administra os prefixos
por versão. O Maestro nunca muda o prefixo do npm automaticamente.

`orquestrador-maestro doctor --strict` usa o relatório PowerShell quando
disponível; no Unix sem PowerShell, usa Node.js e o verificador Unix já
existente, incluindo as verificações estritas de integridade. O relatório
portável não reproduz todos os diagnósticos detalhados do doctor.ps1.
`--home-path PATH` permite diagnosticar outra instalação.

### Targets e Claude Code

Em `targets list --json`, `Enabled` é a seleção do Maestro; `Detection` é
a evidência observada do cliente; `DetectionReason` explica a classificação;
`Configuration` diferencia pasta ausente, presente ou gerenciada. Uma pasta
criada pelo Maestro não prova a presença de um executável; uma integração
habilitada pode estar com a CLI indisponível.

O arquivo compartilhado `orquestrador-maestro/SKILL.md` é neutro quanto ao
cliente. Se uma instalação antiga preservou instruções específicas de outro
cliente ou referências ao home de outro usuário, o CLI sinaliza o arquivo
relativo e preserva sua personalização. Revise as diferenças, faça backup
fora da raiz de skills nativas e, somente se quiser substituir o conteúdo
personalizado, retire a pasta antiga e execute `orquestrador-maestro update`.
Não apague arquivos pessoais nem substitua settings.json do Claude.

O Maestro instala `.claude/CLAUDE.md` e `.claude/hooks.md` como orientação
textual quando o perfil Claude é selecionado. Isso não instala hooks
executáveis por si só. Abra uma **nova sessão** do Claude Code após install,
update ou targets add; verifique a memória global carregada com os recursos
de inspeção do próprio cliente (e confirme a disponibilidade da skill).
A presença dos arquivos no disco não comprova que uma sessão os carregou.
