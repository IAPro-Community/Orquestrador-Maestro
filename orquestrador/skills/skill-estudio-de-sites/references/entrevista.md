# Entrevista, verdade do negócio e material real

## Perguntas: todas juntas, cinco no máximo

Pergunte só o que muda o site e que você não consegue descobrir sozinho (no modo MELHORAR ou RECRIAR, o `INVENTARIO.md` já responde metade). Cada pergunta vem com opções e a sua recomendação primeiro. Linguagem simples: nada de "hero", "parallax", "CTA", "API" sem explicar.

1. **Qual é o nome, escrito certinho, e o que é isso em uma frase?** Repita o que você entendeu e peça confirmação. Nome ditado ou digitado rápido erra, e o erro aparece em todo título e toda imagem.
2. **É seu (ou do seu cliente) ou é um site conceito de uma marca que não é sua?** Define o aviso do rodapé e para onde a chamada leva.
3. **Quem chega nesse site e o que você quer que essa pessoa faça?** Uma ação só: comprar, pedir orçamento, chamar no WhatsApp, agendar, baixar, assinar. Todos os botões principais levam a ela.
4. **O que você tem de verdade pra mostrar?** Fotos, logo, textos, depoimentos com autorização, números com fonte, o site atual. Diga o que cada coisa que falta vai custar em qualidade.
5. **Quanto pode gastar com imagens geradas? Quer vídeo?** Dê a ordem de grandeza antes (veja "Custo"). Recomende só imagens; vídeo só com pedido.

Perguntas que entram no lugar de uma das acima conforme o tipo: variantes reais do produto (produto), região atendida e horário (negócio local), o que o plano grátis inclui (SaaS), quais trabalhos mostrar e pra que tipo de cliente (portfólio), data e local (evento).

Se a pessoa disser "decide você" ou não houver ninguém pra responder: escolha a opção mais específica a este negócio, anote no `PROJETO.md` e avise na entrega. Dado que falta continua de fora.

## A verdade do negócio (o estoque de material)

Antes de escrever uma linha do site, junte e anote no `PROJETO.md`, com a fonte de cada item (a pessoa, o site atual, a embalagem, uma notícia):

- nome exato da marca, do produto, de cada variante, serviço ou plano;
- o que é oferecido e o que cada item inclui;
- provas: fatos, números, clientes, prêmios, tempo de casa, sempre com fonte;
- como se compra ou contrata (o link ou o contato de verdade);
- as três dúvidas que mais aparecem antes de a pessoa fechar;
- a coisa mais específica que só este negócio tem.

**Proibido inventar:** preço não publicado, nota de estrelas, depoimento, "nº 1", prêmio, número de clientes, selo, logotipo de cliente. Se não achou, fica de fora e entra na lista "falta" do `PROJETO.md`. Vale para a imagem também: o modelo às vezes desenha um selo ou um texto que não existe. Confira cada imagem.

## Material real

Gerar tudo só a partir de texto deixa o site "com cara de IA": embalagem parecida mas errada, lugar genérico, gente que não existe.

1. Abra uma pasta `referencias/` dentro do site.
2. Salve ali, com nomes claros, o que a pessoa enviar ou o que a própria marca publica: fotos do produto, do lugar, da equipe, do trabalho feito, o logo, telas do app. Não use foto de banco nem de terceiros.
3. Registre a procedência de cada arquivo em `referencias/FONTES.md`.
4. Rode `node <skill>/scripts/paleta.mjs referencias/<foto>` nas principais: a cor do site sai daí.
5. Nos pedidos de imagem, passe essas fotos em `base` (veja `imagens.md`).

Sem nenhuma imagem real: avise antes que o resultado vai ser uma interpretação e ponha "imagens ilustrativas" no rodapé. Para gente (equipe, clientes), não gere rostos: peça fotos reais ou mostre o trabalho, o lugar, as mãos, o resultado.

## Custo

- Imagem gerada custa centavos, mas a conta cresce: um site de produto com várias versões e elementos soltos pode passar de 20; um site de serviço costuma precisar de 3 a 10, ou nenhuma se houver boas fotos reais.
- O preço muda. Confira na página de preços do provedor, ponha em `preco` no plano de imagens e combine um `teto`. Nunca chute preço.
- Vídeo é bem mais caro e quase sempre dispensável: o movimento vem da rolagem. Só com pedido, com o preço mostrado antes e um teste no modo mais barato.
- Gere em lotes pequenos e confira entre eles.
