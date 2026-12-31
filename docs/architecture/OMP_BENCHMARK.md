# Benchmark de consumo — Maestro CLI (medido, 2026-12-18)

Dados brutos: [`benchmarks/omp-cli-economy-2026-12-18.json`](benchmarks/omp-cli-economy-2026-12-18.json). Reproduzir: `node scripts/benchmark-omp-cli.js --account claude:<perfil> --runs 3 --approve-real-usage`.

## Método

* Harness e modelo reais: Claude Code + `claude-haiku-5-5`, pelo Nexus, mesma conta nas três condições. Projetos descartáveis, recriados a cada execução (6 arquivos pequenos, dois deles distratores).
* Duas tarefas: **simples** (trocar o texto de um label em `view.html`) e **padrão** (implementar uma validação com 4 casos de teste). Qualidade = `npm test` do projeto passa no resultado final (checkout nativo ou worktree do Maestro).
* Condições: **1** harness nativo sem Maestro (`claude --print`, `acceptEdits`); **3** Maestro com planejador + implementador sempre; **4** Maestro com a seleção de estratégia (tarefa simples + `@arquivo` ⇒ direto, sem planejador). Mediana de 3 execuções por célula.
* Números exatamente como o Claude Code reporta (`usage`, `num_turns`, `total_cost_usd`, que é a estimativa do próprio Claude Code em preço de API, não uma cobrança da assinatura). "Entrada nova" = `input_tokens + cache_creation`; "cache" = `cache_read`.

## Resultados (mediana de 3)

**Tarefa simples**

| Condição | Passou | Chamadas | Duração | Entrada nova | Cache lido | Saída | Custo est. |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 harness nativo | 3/3 | 1 | 11,4 s | 14 442 | 117 300 | 1 286 | US$ 0,00470 |
| 3 Maestro plano + implementação | **2/3** | 2 | 20,8 s | 25 448 | 71 275 | 1 910 | US$ 0,00678 |
| 4 Maestro com gate (direto) | 3/3 | 1 | **8,6 s** | **12 494** | 45 880 | **448** | **US$ 0,00318** |

**Tarefa padrão**

| Condição | Passou | Chamadas | Duração | Entrada nova | Cache lido | Saída | Custo est. |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 harness nativo | 3/3 | 1 | 12,7 s | 14 423 | 95 555 | 1 456 | US$ 0,00469 |
| 3 Maestro plano + implementação | 3/3 | 2 | 26,9 s | 26 478 | 91 330 | 2 613 | US$ 0,00751 |
| 4 Maestro com gate (= planejado aqui) | 3/3 | 2 | 27,4 s | 26 422 | 91 287 | 2 704 | US$ 0,00753 |

## O que isso prova (e o que não)

* **Economia comprovada, só no caso direto:** na tarefa simples com arquivo citado, o gate reduziu em ~32 % o custo estimado, ~25 % a duração e ~65 % os tokens de saída em relação ao harness nativo (e ~53 % de custo em relação ao plano + implementação), com 3/3 de testes passando.
* **Sem economia na tarefa padrão:** com planejador separado o Maestro gastou ~60 % mais (2 chamadas, ~2× a duração) que o harness nativo. O que ele entrega a mais não é token: worktree isolada, escopo de arquivos, prova do modelo, verificação independente, registro auditável, aprovação do plano. Quem só quer economizar deve usar `build`/direto ou o harness nativo.
* **"Contexto mínimo" não foi o fator dominante:** o implementador recebe só o plano, mas cada chamada ainda carrega o prompt de sistema do Claude Code (≈ 12–14 mil tokens de entrada nova); duas chamadas pagam isso duas vezes. A redução vem de eliminar a chamada do planejador, não de encurtar o contexto.
* **Robustez:** 1 de 3 execuções do planejador na tarefa simples falhou com `PLAN_INVALID` (JSON de plano inválido do Haiku); o Maestro bloqueou em vez de seguir, e a execução contou como falha de qualidade. Não há retentativa automática de plano.
* **Não medido:** (2) OMP com agentes nativos — exige modelo/login próprio no OMP (OAuth interativo), fora do que foi autorizado; Codex/OpenCode/agy; tarefas maiores; qualidade além de "testes passam"; n=3 por célula e uma tarefa por classe, sem teste estatístico. Os números mostram tendência, não uma garantia geral.
