# 17 — Roadmap de investimento

**Decisão proposta.** Reposicionar pela tarefa retomada com segurança. Manter o produto atual durante o teste. Corrigir primeiro o que compromete confiança ou bloqueia publicação, depois financiar apenas uma experiência nova por vez. Capacidade presumida de um mantenedor e contribuições pontuais. Sem prazo contratado.

| Ordem | Iniciativa e resultado esperado | Valor e custo do atraso | Esforço | Confiança | Depende de |
|---|---|---|---|---|---|
| P0 | INIT-00 · Restaurar backup gerado pelo próprio update | Recuperação indisponível em fluxo publicado. Bloqueia confiança na próxima atualização | M | Alta | EVD-B04 |
| P0 | INIT-01 · Conter execução de efeito incerto | Evita aceitar ou repetir escrita indevida. Bloqueia expansão autônoma | G | Alta no risco | EVD-E06 |
| P0 | INIT-03 · Restabelecer build do portal e verificar dependências | A documentação da linha local não chega ao usuário. Bloqueia este canal | M | Alta no build | EVD-U04, E05 |
| P1 | INIT-02 · Distinguir alteração, prova e desfazer | Evita decisão errada antes da promoção da TUI | M | Alta | SPEC-02 |
| P1 | INIT-04 · Tornar instalação e primeiro uso previsíveis | Reduz mudanças inesperadas, esforço e erro de roteamento em ambas as linhas | G | Alta no comportamento | SPEC-01 |
| P1 | INIT-05 · Testar demanda antes de ampliar a solução | Evita investir em um problema raro | P | Baixa na demanda | EXP-01 |
| P1 | INIT-07 · Consentimento explícito | Evita ambiguidade antes de medir uso | P | Média | EVD-E07 |
| P2 | INIT-06 · Transferência verificável mínima | Potencial diferencial. Atraso aceitável enquanto o teste manual é barato | M | Baixa | INIT-05 e EXP-02 |
| P2 | INIT-08 · Isolar decisão do executor | Amplia capacidade de mudança e revisão | G | Média | INIT-01 e paridade |
| P2 | INIT-09 · Recuperar navegação móvel e por teclado | Reduz abandono por detalhe invisível e baixo contraste | M | Alta no defeito | INIT-03 |
| P3 | INIT-10 · Consolidar roteamento e orientações | Evita recomendações inconsistentes, após resolver o escopo | M | Média | INIT-04 |
| P3 | INIT-11 · Medir manutenção e retenção de histórico | Evita migração especulativa, revela custo de suporte | P | Média | EXP-06 |
| P4 | INIT-12 · Decidir futuro da TUI e da automação prolongada | Alto custo de oportunidade de expandir sem dados | G | Baixa | INIT-01, 02, 05 e 06 |

P equivale a mudança isolada ou estudo pequeno, M cruza um contrato ou jornada, G requer várias entregas e homologação, GG designa substituição abrangente. A classificação P0 delimita o canal afetado. Não há recomendação de retirar a versão npm estável com base em experimento local.

## Sequência para uma pessoa

1. Reproduzir e corrigir o rollback com os backups reais da fixture. Registrar bloqueio de promoção de autonomia e separar a correção do build da revisão de dependências. Usar fixtures já existentes para caracterização.
2. Fazer a primeira rodada de entrevistas enquanto se estabilizam consentimento, instalação e mensagens. Sem demanda, encerrar a expansão funcional aqui.
3. Comparar resumo manual, solução nativa e projeção do Maestro. Só autorizar o incremento de produto se houver benefício repetido sem piorar precisão ou privacidade.
4. Extrair responsabilidades onde os testes mostrarem risco ou atrito recorrente. Manter expansão da TUI, novos providers e serviço persistente fora da fila ativa.

Cada item possui [ficha executável](backlog/iniciativas.md). A [estratégia de validação](19-validation-strategy.md) define como cancelar ou redirecionar a aposta. As prioridades são recomendações desta auditoria. Não alteram as issues ou o ROADMAP vigente.
