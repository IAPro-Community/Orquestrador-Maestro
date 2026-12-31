# 20 — Pitch executivo · Retome a tarefa sabendo o que ainda falta provar

## 1. O momento da interrupção

Uma IA mudou a validação de cadastro. O teste passou, mas alguém editou o arquivo em seguida. A sessão acabou. Quando outra pessoa abre o repositório, ela precisa saber se pode aceitar a mudança ou se está olhando para um teste vencido. É uma situação hipotética para [mantenedores e revisores](02-problem-discovery.md). Um aceite incorreto pode levar a retrabalho.

## 2. Como se resolve hoje

A equipe lê a conversa, procura o diff, consulta o PR e roda testes novamente. [Git, CI e agentes nativos](03-market-research.md) frequentemente resolvem o problema. Nosso público inicial é quem ainda precisa reconstruir decisões ao alternar sessões ou ferramentas no mesmo projeto.

## 3. A proposta

O Maestro organiza localmente objetivo, alterações, verificações e pendências. A experiência que queremos testar é abrir uma tarefa e ver imediatamente que o teste pertence a uma versão anterior. O revisor confere a diferença, autoriza nova verificação e decide se aceita. O usuário escolhe a IA.

## 4. Por que escolher o Maestro

A hipótese de vantagem é preservar a relação entre **critério, estado do trabalho e evidência** mesmo quando muda o cliente. O resumo portátil e a interpretação de validade são uma [proposta](specs/03-retomada.md). A vantagem será real se revisores tomarem decisões melhores ou gastarem menos tempo do que com ferramentas nativas.

## 5. O que já existe

A [versão publicada](evidence/baseline.md) traz CLI, instalação, contexto, skills, memória, runtime e verificação. A cópia em desenvolvimento inclui uma interface de terminal com revisão de mudanças e aplicação explícita. Há [testes reais de interface com modelos simulados](evidence/ux-terminal.md). O código existente permite testar a tese sem financiar outra plataforma.

## 6. O que ainda não sabemos

Não sabemos quantas tarefas sofrem esse problema, quem volta na semana seguinte ou quem pagaria. Há [falha reproduzida de rollback](evidence/rollback.md) e [limitações com provedores reais](../product/REAL_PROVIDER_CERTIFICATION.md). Nenhuma promessa de autonomia noturna, economia geral ou suporte universal entra no pitch.

## 7. Pedido de investimento

Autorizar uma etapa delimitada de recuperação e pesquisa. Corrigir o retorno de versão, conter efeitos incertos e testar a passagem de trabalho contra uma alternativa simples. Medir [projetos que retornam com entregas verificadas e aceitas](19-validation-strategy.md), falsos aceites, esforço e custos. Continuar se o ganho se repetir sem piorar segurança. Caso contrário, simplificar. A [objeção ao investimento](21-anti-pitch.md) é parte da decisão.
