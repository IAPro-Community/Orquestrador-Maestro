# Maestro — sessão interativa (primeiro piloto local)

## Reproduzir

Na raiz do Maestro, com Node.js >= 20.19 e Git:

```bash
node --test tests/cli-interactive-session.test.js
node tests/fixtures/interactive-session/demo.js
```

O demo POSIX usa **dois executáveis simulados**, cria um cadastro fictício em
um repositório temporário e abre o mesmo comando da CLI. Escolha o perfil 1,
descreva "Rejeitar nome vazio ou apenas espaços, aceitar Matemática e preservar
a interface", confirme com `sim` nas duas perguntas e use `/plan`, `/diff`,
`/tests`, `/exit`. As confirmações no demo não usam cota. Os quatro testes
do cadastro são reais; a geração do plano e a edição são simuladas.
O demo preserva o diretório temporário para inspeção. Os testes automatizados
removem suas fixtures. Cenários adicionais: `execution-error`, `test-fail`,
`mismatch-planner`, `unverified-executor`, `tamper`, `export-model`.

## Piloto real (não homologado)

```bash
agy --version
agy models
opencode --version
opencode models
node bin/orquestrador-maestro.js session --project-path /caminho/do/projeto
```

Use a CLI oficial e o login já configurado de cada ferramenta. O comando sem
argumentos também abre a sessão se entrada e saída forem um TTY. Não copie nem
leia credenciais. Não haverá fallback, retomada de conversa antiga ou mudança
de conta. O Maestro solicita autorização explícita antes de cada chamada de
agente; a confirmação pode consumir cota do plano contratado. A etapa agy
desativa créditos adicionais via opção oficial da sessão.

O perfil inicial contém o ID Neon para esforço médio e o ID DeepSeek V4.1 Flash
com prefixo OpenCode como candidato. Confirme os IDs no catálogo da instalação;
caso difiram, copie `runtime/interaction/neon-deepseek.json` a um arquivo local
sem credenciais, ajuste exclusivamente os IDs e passe `--profile-file PATH`.
Nenhuma substituição é automática.

## Contrato e limites do MVP

- Apenas agy/Neon e OpenCode/DeepSeek; o primeiro agente usa `--print` (alias
  oficial de `-p`), `--mode plan`, sandbox e regras de negação de escrita,
  shell, rede e MCP por sessão. Não use agy como proxy de inferência.
- O registro de Runs, adaptadores, verificação, Git diff e WorkspaceManager
  existentes continuam sendo a autoridade. São dois Runs, não outra fila.
- A worktree recebe somente o HEAD do projeto original. Alterações locais e
  não rastreadas não são copiadas; não são descartadas. Cria-se uma branch
  local única para compatibilidade com a autoridade de workspace existente;
  nada é aplicado à branch original. A worktree é preservada, inclusive na
  falha. Para descartar conscientemente, remova a worktree com git worktree
  remove (sem --force se houver alterações) e depois a branch local.
- O plano é um JSON pequeno de objetivo, arquivos existentes exatos,
  restrições e critérios. A UI apresenta o plano antes de qualquer edição.
  O executor recebe só esse plano e instruções de escopo; não recebe o
  histórico nem o prompt original. Não permite criação/remoção de arquivos,
  staged changes, mudanças de HEAD, testes ou configuração de verificação.
- As permissões nativas do OpenCode 1.x/2.x são restritas no subprocesso a
  leitura e edição dos arquivos aprovados (sem shell/externos/subagente).
  Na v2, um arquivo de política temporário é criado somente dentro da worktree
  e removido após a execução se íntegro; conflito ou adulteração bloqueia.
  As guardas Git e de integridade da verificação impedem aprovação de uma
  mudança fora do escopo. **Não são um sandbox de SO contra CLI/plugin
  malicioso**. A eficácia das permissões na versão oficial instalada exige
  homologação. Não use projeto ou plugin não confiável.
- Verificações são inferidas antes do planejamento, a partir dos scripts
  lint/typecheck/test/tests/build do package.json. Não há instalação automática
  de dependências. Ausência de comandos, adulteração de arquivos protegidos,
  falha de execução ou testes não passados bloqueiam conclusão.
- O modelo observado vem de `init.model` e resultado de mesma conversa agy;
  no OpenCode, dos eventos de etapa concluída ou dos metadados de uma sessão
  sanitizada obtida via subcomando oficial (`session export ... --sanitize`).
  Só são guardados os IDs observados, não o export. Ausência de formato
  compatível, saída truncada, conflito de identidade ou resultado com erro são
  bloqueios. Evidência é a reportada pela CLI, não uma atestação do backend.
  O modelo solicitado não conta como prova. A antiga admissão durável conserva
  `MODEL_LOCK_DISPATCH_UNSUPPORTED`: não foi alargada sem homologação real.
- A UI mantém plano e diff disponíveis em memória enquanto a sessão estiver aberta.
  O RunStore existente mantém IDs, descrições de tarefas (incluindo o plano
  aprovado como input da implementação), modelos observados, artefatos e
  verificações. Não há histórico bruto de provedor persistido por este recurso.
- Modos de governança existentes não são desativados; políticas incompatíveis
  (por exemplo exigência de revisão independente adicional) bloqueiam.

Referências oficiais consultadas:
- https://antigravity.google/docs/cli/headless/
- https://antigravity.google/docs/cli/reference/
- https://antigravity.google/docs/models/
- https://antigravity.google/docs/permissions/
- https://opencode.ai/docs/cli/commands
- https://opencode.ai/docs/models/
- https://opencode.ai/docs/permissions/
- https://opencode.ai/docs/migrate-v1/
