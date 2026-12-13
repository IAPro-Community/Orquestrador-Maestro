# Direção: a cara que só este site teria

A direção vem antes do código e é escolhida pela pessoa entre 2 ou 3 caminhos (regra 5). Sem ela, todo site converge para o mesmo modelo pronto.

## De onde a direção sai

1. **Do material real.** Rode `node <skill>/scripts/paleta.mjs referencias/<foto> --css` na embalagem, no logo, na fachada, nos prints do site atual. A cor principal e o acento saem daí. O script também diz se texto branco ou escuro fica legível em cima.
2. **Do mundo do negócio.** O que existe fisicamente em volta dele: materiais, texturas, objetos, luz, o jeito que as coisas são dispostas. Uma padaria tem farinha, madeira, papel pardo, vitrine; um escritório de engenharia tem planta, cota, concreto. Liste 5 a 8 coisas concretas: são o vocabulário visual.
3. **De quem visita.** Idade, pressa, aparelho, o que essa pessoa já viu demais. O site de uma clínica pediátrica e o de um estúdio de tatuagem não usam a mesma voz.
4. **De referências, pelo princípio.** Se a pessoa trouxe sites de que gosta, ou você pesquisou (Awwwards, Godly e os melhores do próprio setor), anote o que faz cada um funcionar e por quê, não como copiar.

## Como apresentar os caminhos

Dois ou três, **diferentes de verdade** (não o mesmo layout em três cores). Cada um com um nome, uma frase, e o que a pessoa vai ver:

> **1. Balcão (recomendo).** O site parece a vitrine da padaria de manhã: fundo cor de papel pardo, pães fotografados de cima em tamanho real, preços escritos como na lousa. Passa "feito hoje, aqui".
> **2. Receita.** Tudo organizado como um caderno de receitas: ingredientes soltos, passos numerados, letra de mão nos detalhes. Passa "tem método e tem carinho".
> **3. Madrugada.** Fundo escuro, forno aceso, o pão saindo: quase só fotos e pouca palavra. Mais dramático, mostra menos o cardápio.

Diga a recomendação e por quê. Se puder mostrar em vez de descrever (uma primeira tela rápida de cada), melhor.

Registre a direção escolhida no `PROJETO.md` em cinco linhas: conceito em uma frase, cores (principal, acento, fundo, texto), fontes (título, texto), forma (cantos, linhas, texturas, tipo de imagem), movimento (o quê se mexe e com que caráter).

## As decisões, uma por uma

**Cor.** Uma principal, um acento, neutros. A principal ocupa área; o acento aparece pouco e sempre para a mesma coisa (a chamada). Todo texto passa no contraste: 4,5:1 no texto normal, 3:1 no grande. O verificador mede contra o fundo real.

**Tipografia.** A fonte do título carrega a personalidade: escolha uma com caráter e ligada ao mundo do negócio. A do texto é discreta e boa de ler. No máximo duas famílias e uma terceira só como tempero. Escala com saltos claros (título bem maior que o texto, não um pouco maior). Evite as escolhas automáticas: se a primeira fonte que veio à cabeça é a que todo site usa, procure a segunda.

**Composição.** Um ponto focal por tela. Alterne o ritmo: tela cheia, coluna estreita, grade, respiro. Assimetria com intenção vale mais que tudo centralizado. Imagem grande de verdade, não miniatura decorada. Espaço em branco é material, não sobra.

**Imagem.** Real primeiro. Gerada só a partir de referência real e para o que a foto não alcança (recorte limpo, variação, cena impossível). Um estilo só no site inteiro: mesma luz, mesmo ângulo, mesmo tratamento.

**Movimento.** Tem que explicar ou orientar: mostrar de onde veio, o que mudou, o que é clicável, como o produto funciona. Poucas coisas, com o mesmo caráter (a mesma curva e duração em todo o site). O momento-assinatura é o único lugar de espetáculo. Detalhes em `efeitos.md`.

**Texto.** Curto, concreto, na voz do negócio. Título diz o benefício com as palavras do cliente. Botão diz o que acontece ("Pedir orçamento", não "Saiba mais"). Corte adjetivo que qualquer concorrente poderia usar.

## Cara de modelo pronto: a lista do que evitar

Se três ou mais aparecem juntos, o site vai parecer feito por máquina:

- gradiente roxo-azul de fundo, brilhos e cartões de vidro sem motivo;
- três cartões iguais com ícone, título e uma frase;
- tudo centralizado, do começo ao fim;
- a mesma sans-serif geométrica de todo site, em pesos médios;
- cantos muito arredondados em tudo, sombras suaves em tudo;
- ícones de traço genéricos no lugar de imagem;
- foto de banco: gente sorrindo para o notebook, aperto de mão;
- "Transforme", "Potencialize", "Soluções inovadoras", "Bem-vindo ao";
- emoji como ícone, selo de "nº 1" sem fonte, contadores subindo até números inventados;
- seções todas com a mesma altura, o mesmo fundo e a mesma animação de entrada.

E a armadilha desta própria skill: usar `modelo/base/` como desenho pronto. Ele é um esqueleto técnico (estrutura, acessibilidade, movimento reduzido); a composição, as cores e a tipografia nascem do negócio.

## O teste da direção

Mostre a primeira tela a alguém sem o logo. Dá pra dizer de que tipo de negócio é? Dava pra ser de um concorrente? Se dava, falta o que só este tem.
