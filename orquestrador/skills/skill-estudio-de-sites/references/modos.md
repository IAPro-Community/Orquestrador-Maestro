# Os três modos: criar, melhorar, recriar

Descubra o modo pela primeira mensagem. Na dúvida entre melhorar e recriar, pergunte uma vez: "Quer que eu mantenha a estrutura do site atual e melhore, ou refaça do zero aproveitando o conteúdo?"

| A pessoa trouxe | Modo | O que fica | O que muda |
|---|---|---|---|
| Uma descrição, um produto, uma ideia | CRIAR | nada (não há site) | tudo nasce da entrevista |
| Um site dela (URL ou código) e quer "melhorar" | MELHORAR | estrutura, tecnologia, endereços, conteúdo | o que o diagnóstico apontar |
| Um site dela e quer "refazer", "recriar", "modernizar" | RECRIAR | conteúdo real, marca, endereços | estrutura, visual, código |
| Um site de outra pessoa como exemplo ("quero um assim") | CRIAR com referência | nada do site de referência | princípios, adaptados |

## De quem é o site (pergunte antes de capturar qualquer coisa pra reaproveitar)

- **É da pessoa ou do cliente dela:** conteúdo, marca e imagens podem ser reaproveitados.
- **É de terceiro e serve de referência:** capture só para estudar. Anote o que o faz funcionar (hierarquia, ritmo, tipo de prova, interação) e por que isso serviria a este negócio. Não copie texto, imagem, logo, nome, código nem o desenho tela por tela. O resultado tem que ser reconhecível como outro site.
- **É de uma marca famosa e a pessoa quer um "site conceito":** vale a regra 8 do SKILL.md: aviso "site conceito, não oficial" no rodapé e chamada que leva ao site oficial.
- Pedido para se passar por outra empresa, clonar página de login ou de pagamento: recuse.

## Modo CRIAR

Siga o workflow do SKILL.md na ordem. O risco aqui é o genérico: sem material real, tudo vira modelo pronto. Insista em fotos, textos e fatos de verdade na entrevista; se não houver, diga o que vai ser interpretação e marque no rodapé "imagens ilustrativas" quando forem.

## Modo MELHORAR

O site continua sendo o mesmo site. Você entra como quem reforma, não como quem demole.

1. **Capturar e medir o antes.**
   ```
   node <skill>/scripts/capturar.mjs --url <endereço> --saida <pasta>/captura --paginas 5
   node <skill>/scripts/verificar.mjs --url <endereço> --saida <pasta>/antes
   ```
   Se há código local, rode o projeto como ele já roda (leia o README e o `package.json`) e aponte os scripts para o endereço local.
2. **Diagnóstico em três colunas**, escrito no `PROJETO.md` e mostrado à pessoa em linguagem simples:
   - *Atrapalha quem visita* (não dá pra entender o que é, chamada escondida, texto ilegível, quebra no celular, lento);
   - *Enfraquece a confiança* (cara de modelo pronto, foto de banco, texto vago, dado sem prova);
   - *Detalhe* (espaçamento, alinhamento, estados de botão, foco do teclado).
   Use o `RELATORIO.md` do antes, as pranchas e o `INVENTARIO.md`. Cada item diz o que a pessoa vê e o que isso custa.
3. **Proposta em 3 tamanhos** (regra 5), com a recomendação primeiro: *ajuste fino* (mesma cara, problemas resolvidos), *renovação* (mesma estrutura, direção visual nova), *recriação* (vira o modo RECRIAR). Diga o que cada um muda e o que não muda.
4. **Mudar pouco de cada vez**, na tecnologia e no estilo de código que o projeto já tem. Trabalhe numa branch ou cópia. Não troque framework, não reescreva o que funciona, não mexa em rastreamento, formulários e endereços sem combinar.
5. **Medir o depois** com `--comparar <pasta>/antes`. A tabela "Antes e depois" vai na entrega. Algo piorou? Conserte ou explique.

O que nunca se perde numa melhoria: endereços das páginas (links antigos continuam funcionando), título e descrição que já trazem visita, textos legais, códigos de medição, o destino dos formulários.

## Modo RECRIAR

O conteúdo é o mesmo; o site é novo.

1. **Capturar** como no modo MELHORAR (com `--paginas`, pra pegar o conteúdo das páginas internas) e **medir o antes**.
2. **Triagem do inventário com a pessoa**, em três listas: *fica* (conteúdo e fatos que valem), *sai* (velho, repetido, vago), *falta* (o que o site novo precisa e não existe: foto, prova, resposta a uma dúvida). O que "falta" não se inventa: pede-se.
3. **Mapa de endereços**: cada página antiga tem um destino no site novo (ou um redirecionamento). Anote no `PROJETO.md`.
4. Daqui em diante é o workflow do modo CRIAR, com duas vantagens: você já tem o estoque de verdade e uma medida de partida para bater.
5. **Reaproveitar imagens da pessoa**: peça os arquivos originais (os do site costumam estar comprimidos). Só baixe do site antigo o que ela confirmar que é dela.
6. **Entrega com antes e depois**: tabela do `--comparar`, duas pranchas lado a lado e a lista do que foi cortado do site antigo, para a pessoa aprovar o corte.

## Sinais de que o modo está errado

- Em MELHORAR, a lista de mudanças toca mais da metade das seções: proponha RECRIAR.
- Em RECRIAR, a pessoa só reclamava de duas coisas: proponha MELHORAR e economize o resto.
- Em CRIAR com referência, o rascunho ficou parecido demais com a referência: volte à direção (`direcao.md`).
