# Arquitetura observada · processos e sequência

Os diagramas usam texto para renderizar também em terminal e no portal. Setas indicam chamadas ou fluxo de dados. O caminho interativo OMP é experimental e existe somente na árvore de desenvolvimento avaliada.

## Contexto e persistência

```text
Pessoa ── navegador ── Pages (React, conteúdo e simulador estáticos)
   │                         ↑ geração a partir de docs e manifests
   ├── CLI tradicional ── scripts de instalação ── perfis, regras, hooks
   │       │                                         │
   │       ├── contexto, skills, memória  ←── ferramenta já escolhida
   │       │           │
   │       │           └── DEV local e memória episódica JSONL
   │       └───────────────┐
   ├── sessão clássica ────┤
   └── OMP + extensão ─────┤ sessão, revisão e decisão de aplicação
                           ↓
Cliente local ── stdio ── Bridge ── serviços de projeto, memória e runs
                           │
                 aplicação Maestro ← supervisor e worker local
                    ├── RunStore JSON + eventos, decisões e provas
                    ├── Git, workspace compartilhado ou worktree
                    ├── adaptador ── CLI do provider ── serviço externo
                    └── verificação ── scripts do projeto

CLI ── consentimento + destino + chave ── telemetria remota opcional
Benchmark separado ── cenários, drivers, verificadores e relatórios
```

O desenho agrupa consumidores do runtime. A sessão usa serviços locais sem exigir o Bridge. Nexus pode consumir o contrato ou selecionar uma conta para o processo do provider. O site não executa o projeto do visitante.

## Sequências que não devem ser confundidas

```text
RUN DIRETO
cliente → runs.create → execução local → verificação → resposta

ADMISSÃO DURÁVEL, quando anunciada
cliente → runs.submit → validar escopo, plano e aprovação
        → persistir submissão e identidade → ACK PENDING_WORKER
worker  → reservar execução com lease e fence → ordem de dependências
        → preparar e vincular Run → marcar despacho → provider
        → verificar → persistir resultado → avaliar objetivo
cliente → consultar estado e evidência → decidir próximo passo

FALHA COM EFEITO INCERTO
expiração → inspecionar → reconciliar sob autorização → quarentena
          → confirmar término do processo e inspecionar arquivos
          → decidir recuperação sem repetir efeitos automaticamente

SESSÃO EXPERIMENTAL
pedido → perfil e escopo → plano quando necessário → cópia de trabalho
       → execução e testes → resultado pendente → decisão humana
       ├── aplicar → verificar conflito → patch no checkout → estado do undo
       ├── adiar → manter pendência
       └── descartar → limpar recursos próprios
```

Fontes em [Auditoria de arquitetura](../07-architecture-audit.md) e [registro de evidências](../evidence/engenharia.md). Para a recuperação, a confirmação de término é uma obrigação operacional, ainda sem garantia automática universal.
