# 06 · Da descoberta à decisão de aplicar

**A primeira demonstração deveria terminar em uma decisão informada sobre uma mudança.** Hoje o visitante consegue descobrir como o roteador escolhe uma skill. Para perceber o valor de preservar o projeto, verificar uma mudança e decidir com segurança, precisa percorrer outro caminho. Esta é uma inferência da inspeção guiada. Ainda falta medir o comportamento de pessoas estreantes.

## Pareceres independentes

**Usuário iniciante · inspeção de primeiro uso.** “Menos contexto. Mais controle.” me dá uma intenção, mas não explica qual tarefa fica mais simples. No simulador consigo obter uma classificação. No guia preciso entender quatro termos, criar sete arquivos e escolher uma skill antes de pedir uma tarefa. O resultado pelo qual eu voltaria seria recuperar uma correção já testada e entender em qual pasta ela está. Prioridade sugerida para o onboarding: um projeto de exemplo com um defeito, uma verificação e uma saída reversível. Fontes [guia](../START-HERE.md) e [jornadas web](evidence/ux-web.md). Este parecer é uma leitura da jornada pelo avaliador, sem entrevista.

**Product Designer · crítica de interação.** A decisão final, o aviso de uso de cota e o caminho de recuperação são elementos mais informativos do que a contagem de skills. O terminal dá nomes às etapas e oferece uma tecla de saída. O catálogo mobile pode mudar de estado sem mostrar o conteúdo solicitado. A prioridade de design é tornar cada resultado perceptível e distinguir proposta, verificação e aplicação. Preservaria o contraste funcional do foco nos botões e a navegação de revisão por teclado. Fontes [telas e decisões](evidence/ux-terminal.md) e [inspeção visual](evidence/ux-web.md).

**Conflito.** O iniciante quer o mínimo de escolhas. O designer quer mostrar autorização, risco e evidência. Reduzir escolhas de configuração no início e manter as decisões que alteram arquivos ou consomem cota. O sucesso combinado exige que uma pessoa consiga explicar o custo autorizado, a verificação executada e o destino da mudança sem assistência.

## Percursos observados

A CLI interativa e a TUI são experiências da árvore local `6c5a685` mais as cinco mudanças no launcher e testes e a nova extensão `host-model.mjs`. A distribuição [npm 1.3.1](https://registry.npmjs.org/@iapro%2forquestrador-maestro-cli/1.3.1) expõe apenas o binário `orquestrador-maestro`. O site representa a descoberta do produto. O simulador não executa código do projeto.

| Jornada | Evidência observada | Interpretação |
|---|---|---|
| Descobrir → testar | A ação primária leva ao simulador. A alternativa conduz a um guia com previsão de dez minutos. | O tempo é uma estimativa editorial para os primeiros passos. Não mede valor entregue. |
| Configurar e planejar | No modo clássico, confirmar perfil, informar tarefa, autorizar modelo e aprovar plano consomem quatro entradas antes de consultar o resultado. | A aceitação explícita é visível. O perfil pré-selecionado adiciona confirmação mesmo quando só há uma opção. |
| Alterar → verificar → decidir | A TUI permite enviar pedido, autorizar sessão e escolher o destino do resultado. É possível abrir o diff, ajustar, adiar e desfazer. | Preservar essa sequência. Ver o diff exige uma decisão adicional. |
| Aguardar ou interromper | A TUI indicou plano, arquivo em edição, testes, tempo e Esc. O cancelamento encerrou o executor da fixture. | Feedback útil para operações demoradas. Medir com modelos reais antes de prometer tempos. |
| Falha e recuperação | A TUI permitiu selecionar outra conta simulada e corrigir após teste falho. A sessão clássica devolveu código de cota sem ação. | Diferenciar limite de serviço, autorização, execução e resultado. |
| Retomar | A TUI preservou pendência depois de uma pergunta. A sessão clássica manteve a worktree após teste bem-sucedido. | “Concluído” no modo clássico não coloca a alteração na árvore principal. |

Detalhes de reprodução e resultados dos [37 testes de interação](evidence/ux-terminal.md). Não extrapolar os tempos de automação para tempo até valor de um iniciante. A experiência com conta real, a instalação interativa completa do OMP, o uso de leitor de tela e o comportamento em outros sistemas operacionais continuam sem validação nesta inspeção.

## Achados e critérios de aceite

| Achado e severidade | Evidência e impacto na jornada | Mudança proposta e verificação |
|---|---|---|
| FND-U01 · alta · ativação | EVD-U01. [Guia inicial](../START-HERE.md), passos 1 a 4. Depende de navegar por referências em texto e criar sete arquivos antes de usar a primeira skill. | Oferecer uma tarefa descartável verificável antes da adoção de memória. Aceite quando alguém puder seguir apenas os links e comandos da página, observar a prova e encerrar sem criar a hierarquia manualmente. |
| FND-U02 · alta · confiança | [EVD-U02](evidence/ux-terminal.md). Sem testes, o título “Pronto” compete com o alerta de verificação ausente. A alteração ainda pode ser aplicada. | Usar “Alteração sem verificação”. Manter “Ver diff” pré-selecionado. Exercitar aprovação, recusa e retomada nos estados verificado, falho, ausente e com testes alterados. Nenhum deve confundir aprovação com teste passado. |
| FND-U03 · alta · instalação | EVD-U03. O [guia experimental](../maestro-cli/1-comecar.md) alerta que a tela não saiu no npm, mas o bloco copiável instala o pacote e invoca o binário ausente. “Node 20+” também admite versões abaixo de 20.19.0. | Separar a instalação publicada do caminho de desenvolvimento, especificar a localização do clone e fixar o mínimo real. Executar cada bloco em ambiente limpo sem binários preexistentes e exigir que o último comando seja resolvido. |
| FND-U04 · alta · publicação | [EVD-U04](evidence/ux-web.md). O build do site falhou na documentação OMP anterior à auditoria. A rota de definição do produto também aparece duplicada. | Escapar a comparação em Markdown, definir destinos únicos e verificar a navegação gerada. Exigir build limpo, ausência de rotas duplicadas e resposta válida para os dois registros do índice. |
| FND-U05 · média · recuperação | [EVD-U05](evidence/ux-terminal.md). Ao esgotar a cota, a sessão clássica exibe divergência de comprovação de modelo e repete o código de quota. | Priorizar a causa acionável, indicar o estado do projeto e como repetir a operação após recuperar cota. Validar texto e saída 1 na fixture de quota, sem trocar de conta automaticamente. |
| FND-U06 · alta no mobile · catálogo | [EVD-U07](evidence/ux-web.md). A 390 px, o painel da skill selecionada começou a 8.991 px do topo da janela. Filtrar até zero resultados manteve o detalhe antigo. | Em coluna única, expandir o detalhe junto ao cartão ou mover o foco a um painel com retorno. Limpar a seleção filtrada. Testar teclado e toque em 320 e 390 px, com detalhe visível e retorno ao cartão correto. |
| FND-U07 · média · leitura e teclado | [EVD-U07](evidence/ux-web.md). Contraste de 3,66 para 1 em texto pequeno e regiões roláveis sem foco na página inicial. | Ajustar o par de cores compartilhado e garantir que todo conteúdo rolável seja alcançável. Repetir a varredura e o percurso por Tab e setas nas duas larguras, incluindo zoom. |
| FND-U08 · média · descoberta | [EVD-U01](evidence/ux-web.md). Um pedido natural para corrigir o cadastro levou a diagnóstico em modo de leitura com confiança baixa. O identificador canônico elevou a confiança. | Explicar o que o diagnóstico permite, oferecer reformulação ou uma ação de exemplo e pedir escolha antes de qualquer edição. Testar com pedidos inéditos em português, separando compreensão do resultado e acerto da rota. |

A gravidade acima combina bloqueio de jornada e custo de interpretação. A frequência populacional é desconhecida. O [protocolo web](evidence/ux-web.md) distingue a medição inicial num artefato anterior da contraprova com o catálogo atual em servidor de desenvolvimento.

## Proposta de experiência a testar

Para uma correção em repositório de exemplo, iniciar com o defeito e um teste reproduzível. Antes de chamar um modelo, mostrar provedor, escopo e autorização de uso de cota. Exibir os arquivos alterados e a prova separadamente. Exemplo de tela conceitual, sem inferir sucesso na ausência de verificação.

```text
Alteração proposta em form.js            Projeto original preservado
Verificação ausente                      Nenhum teste configurado
Próximo passo recomendado                Revisar a diferença
[Ver diff]  [Pedir ajuste]  [Decidir depois]  [Descartar]
```

Após revisão, oferecer aprovação explícita, com opção de desistir. O teste de usabilidade termina perguntando qual arquivo mudou, qual teste comprovou a correção, como desfazer e o que permaneceria se o usuário saísse. Registrar decisões equivocadas, pedidos de ajuda e tempo até a primeira evidência compreendida. Comparar guia atual, protótipo e fluxo nativo da ferramenta sobre a mesma tarefa.

O comando `init-dev` já permite preparar a estrutura de memória, mas [o experimento de roteamento](evidence/roteamento.md) mostrou que os arquivos novos influenciaram a classificação da tarefa no CLI. Verificar o efeito da inicialização no escopo antes de recomendá-la como primeiro passo. O simulador web usa o roteador v2 e o ensaio do CLI usa v3, portanto os resultados observados em cada superfície não são intercambiáveis.
