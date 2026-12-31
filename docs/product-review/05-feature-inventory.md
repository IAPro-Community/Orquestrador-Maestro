# 05 — O que o produto faz e o que merece investimento

O inventário cruza o despacho de comandos com o Bridge, os manifests e a experiência observada. A unidade de decisão é uma capacidade que o usuário pode escolher. Aliases, subcomandos, métodos e skills ficam identificados no [índice técnico EVD-F01](evidence/superficies.md). A classificação da [matriz](../product/CAPABILITY_MATRIX.json) é uma declaração do projeto. Uma entrada pode ser estável e ainda custar mais do que vale.

## Como ler

As três letras representam complexidade interna, dificuldade de uso e custo de manutenção, respectivamente. B, M e A significam baixo, médio e alto. São juízos relativos sobre dependências, decisões exigidas e ambientes a suportar. P indica presença na linha publicada, D novidade local, X experimento, H hipótese. Não há dados por função que comprovem uso recorrente. Há [relatos públicos](01-project-history.md), [execuções](10-testing-audit.md) e [sessões observadas](06-ux-ui-audit.md).

| ID e capacidade | Quem ganha e com quê | Estado e custo | Dependência, risco ou sobreposição | Decisão e condição |
|---|---|---|---|---|
| F01 bootstrap npm, Bash, PowerShell | Iniciante obtém ambiente funcional | P AMA | SO, Node, permissões e múltiplos instaladores | SIMPLIFY contratos e saída idênticos antes de novo canal |
| F02 instalação, perfis e prévia | Operador controla arquivos por ferramenta | P AAA | Esperado e aplicado divergem em escopo percebido, ver EVD-B02 | IMPROVE exigir escopo inteligível |
| F03 alvos, detecção e sincronização | Quem troca de ferramenta evita reinstalar tudo | P MMA | Catálogo paralelo ao instalador | MERGE usar mesma seleção e plano de F02 |
| F04 atualização, migração, backup, rollback e remoção | Mantenedor preserva personalizações | P AAA | Escrita no home, dados legados e pacote global | IMPROVE INIT-00, provar ida e volta com arquivos humanos |
| F05 verify, doctor, versão e changelog | Suporte identifica instalação quebrada | P MMM | Muitos relatórios para uma decisão | SIMPLIFY mostrar primeira ação e detalhes opcionais |
| F06 contrato de instruções e entrypoints | Usuário leva regras entre IAs | P MBA | Cada cliente carrega regras de modo próprio | KEEP verificar leitura por host |
| F07 DEV, init, compactação, gates e recorrência | Equipe retoma decisões entre sessões | P MAM | Manutenção manual, sobreposição com memória | SIMPLIFY gerar apenas o necessário para a primeira retomada |
| F08 contexto progressivo e inspeção | Desenvolvedor recupera recorte do projeto | P MMB | Git, orçamento e atualidade | KEEP medir informação perdida ao reduzir |
| F09 memória, busca, linha do tempo e promoção | Usuário resgata precedentes | P AMA | JSONL, escopo e obsolescência | IMPROVE origem, validade e revisão humana |
| F10 exportação, importação e retenção | Operador move ou elimina histórico | P MAM | Conteúdo privado e compatibilidade | KEEP prévia, filtragem e recuperação |
| F11 catálogo, aliases, recipes, chains, packs | Usuário descobre capacidades | P MAA | 82 IDs públicos, sincronização e curadoria | SIMPLIFY apresentar por objetivo, preservar IDs |
| F12 roteamento e explicação | Autor de tarefa escolhe procedimento | P/X AMA | Implementação no navegador e variantes v2/v3 | IMPROVE medir erro e opção de ignorar |
| F13 simulador e catálogo web | Visitante testa antes de instalar | P MBM | Paridade parcial com o runtime | KEEP mostrar exemplo até a verificação |
| F14 portal, guias e benchmark público | Visitante entende limites | P MBA | Indexação automática, duplicação de rotas | IMPROVE separar versão e experimento |
| F15 governança, políticas e perfis de interação | Equipe limita ações e interrupções | P MAM | Políticas e perfis com nomes próximos | SIMPLIFY presets com efeito visível |
| F16 lock e estado de workflow | Equipe retoma etapas aprovadas | P AAM | Estado também em missões e submissões | VALIDATE uso por equipes antes de ampliar |
| F17 entrevista, go, plan, grafo e DAG | Autor de tarefa ambígua explicita requisitos | P/X AAA | Perguntas e chamadas adicionais | SIMPLIFY dispensar etapas comprovadamente inúteis em tarefa trivial |
| F18 projetos, missões e inspeção | Quem coordena várias tarefas acompanha escopo | P MAM | Duplicação possível em Nexus | MERGE projeções com F26, manter API |
| F19 execução e detecção de providers | Desenvolvedor usa CLI já contratada | P AAA | Quatro adaptadores com garantias diferentes | KEEP anunciar suporte por operação real |
| F20 seleção de conta, perfil e modelo por etapa | Operador controla onde executar | D/X AAA | Nexus opcional e registros específicos do host | VALIDATE bloquear troca silenciosa |
| F21 worktree, diferenças e observação Git | Autor controla edições e conflitos | P AMA | Diretórios extras, limpeza e concorrência | KEEP exibir origem e responsável pela limpeza |
| F22 inspeção, relatório, cancelamento e artefatos | Revisor explica a execução | P MMM | Estado JSON, lacuna entre saída e resultado | IMPROVE separar processo, prova e aceite |
| F23 verificadores, Resolution e Proof Bundle | Revisor confere critérios | P AMA | Comandos inferidos podem provar pouco | KEEP exigir correspondência com a tarefa |
| F24 Resolution enforce | Operador quer impor critérios | H AAA | Alteraria decisões de execução | VALIDATE em observação antes de qualquer imposição |
| F25 continuidade entre providers | Equipe transfere trabalho com contexto | P AMM | Sessão nativa não é portátil | IMPROVE provar retomada sem repetir ações |
| F26 Bridge stdio, memória, projeções e previews | Cliente integra o núcleo sem copiá-lo | P/X AMA | Contrato v1, escrita condicionada e consulta periódica | KEEP negociação por capacidade |
| F27 submissão, recibo, worker, polling e reconciliação | Operador acompanha trabalho desacoplado | X AAA | ACK, leases, efeitos incertos e processos órfãos | VALIDATE condicionado a INIT-01 |
| F28 Goal Loop e correção limitada | Operador tenta resolver falha verificável | X/D AAA | Custo e privilégio crescem por tentativa | VALIDATE sem promover execução noturna |
| F29 terminal gerenciado | Cliente inicia e interrompe processo | P AAA | Terminal nativo e Nexus já atendem parte do uso | VALIDATE consumidor e isolamento antes de expandir |
| F30 telemetria remota | Mantenedor entende adoção voluntária | P MAM | Consentimento e endpoint | IMPROVE negar estado ambíguo |
| F31 eventos, uso e custos | Operador entende consumo | P MMM | Uso desconhecido e estimativa de preço | KEEP representar ausência explicitamente |
| F32 benchmark A/B, cenários e relatórios | Mantenedor testa promessa de eficiência | P AAA | Containers, contas e validação | KEEP como ferramenta de engenharia |
| F33 comandos legados de benchmark real | Usuário antigo encontra orientação de migração | P BBB | Despacho só devolve erro | REMOVE da descoberta após confirmar ausência de referências, manter diagnóstico de migração |
| F34 adapters, render e hooks de harness | Integrador injeta regras em clientes | P/X AAA | Ciclo de vida específico por host | VALIDATE por host e versão |
| F35 plugin Desktop, MCP e hooks | Usuário desktop pede revisão | X AAA | Instalação lateral e confiança em hooks | REMOVE instalação implícita, preservar escolha explícita |
| F36 sessão clássica | Usuário executa sem OMP | D/X AMM | Entrada padrão interativa muda expectativa | VALIDATE contra CLI direta |
| F37 launcher, doctor, host OMP e menu | Usuário visualiza tarefas no terminal | D/X AMA | Bun, OMP, Linux e fallback | VALIDATE valor incremental antes de portar |
| F38 planejar, implementar, revisar, aplicar e desfazer | Autor avalia mudanças sem tocar no original | D/X AAA | Sentido de pronto e capacidade de desfazer | IMPROVE INIT-02 |
| F39 execução genérica de terceiros | Autor de integração pretende estender o núcleo | H AAA | Novas garantias de autorização e suporte | VALIDATE demanda e proprietário |
| F40 onboarding único por tarefa | Iniciante chega à primeira prova | H MMM | Substitui instrução manual dispersa | REPLACE roteiro inicial, manter referência completa |
| F41 resumo portátil com validade | Próximo revisor retoma de outra IA | H MMM | Pode repetir F08, F23 e F25 | ADD somente projeção dos dados existentes se piloto vencer |

## Consequência para o portfólio

Congelar expansão de provedores, novos modos e execução autônoma enquanto a jornada F02 → F08 → F23 → F25 não demonstrar valor repetido. Os candidatos a remoção atingem uma escolha implícita e atalhos mortos. Não há evidência suficiente para eliminar uma integração utilizada por terceiros. Para isso, exigir busca de consumidores, anúncio, caminho de migração e teste de retorno. Ver [decisões](17-product-roadmap.md).
