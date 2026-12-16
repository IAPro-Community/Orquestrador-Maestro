# Efeitos de impacto

Quatro efeitos prontos, ligados por atributos no HTML: copie `<skill>/modelo/efeitos/efeitos.js` e `efeitos.css` para o site e inclua os dois. `flipbook.mjs` prepara os arquivos dos efeitos que partem de vídeo. Sem JavaScript ou com movimento reduzido, a página fica completa e parada.

Efeito entra onde explica ou convence. Um por site, como momento-assinatura, costuma bastar. Os dois primeiros dependem de vídeo gerado: só a pedido, com preço informado antes e um rascunho barato.

**Vídeo nunca é colocado direto sobre a imagem do site.** Geradores de vídeo raramente devolvem o objeto no tamanho e na posição exatos dos quadros de referência; a diferença é pequena, mas aparece como um salto na troca. Por isso os quadros são alinhados à imagem que já está na página, e a animação começa e termina nela.

## 1. Sequência comandada pela rolagem

O vídeo vira uma sequência de quadros e a rolagem escolhe qual mostrar: descer avança, subir volta. Serve para mostrar uma transformação: a garrafa enchendo, o fone se desmontando, a planta do apartamento sendo mobiliada.

1. **Duas imagens.** A inicial é a que já está no site. A final é uma edição dela (`imagens.md`, passo 4).
2. **O vídeo**, na ferramenta da pessoa, com essas duas como primeiro e último quadro, câmera fixa e fundo de uma cor só (pedido em `prompts.md`).
3. **Preparo:**
   ```
   node <skill>/scripts/flipbook.mjs --video encher.mp4 --saida <site>/img/encher --tirar-fundo --alinhar-a <site>/img/principal.webp --max 72 --largura 900
   ```
   Extrai os quadros, remove o fundo, mede o objeto no primeiro quadro e na imagem do site, encaixa todos os quadros na tela da imagem e grava WebP com `manifesto.json`.
4. **Conferência:** abra `conferir.jpg` (imagem do site e três quadros sobre amarelo, onde resto de fundo aparece). O primeiro quadro deve coincidir com a imagem. Sobrou fundo ou sumiu parte do objeto: ajuste `--tolerancia`.
5. **Na página:**
   ```html
   <div class="sobre-foto">
     <img src="img/principal.webp" alt="..." data-nao-cortar>
     <canvas data-flipbook data-quadros="img/encher/q-%03d.webp" data-total="72" width="900" height="1125"></canvas>
   </div>
   ```
   A seção ao redor marca o tempo (ou `data-secao="#id"`). `data-inicio` (padrão 0.75) diz em que altura da tela o topo da seção dispara o efeito; `data-curso` (padrão 0.6) diz por qual fração da seção ele dura.

Mantenha o objeto grande e imóvel durante a ação e o texto ao lado. De 60 a 90 quadros bastam; o script avisa quando a sequência passa de 3,5 MB.

## 2. Objeto que gira ao abrir a página

Uma rotação curta, de ida e volta, feita com vídeo recortado.

1. **Quadro base:** a imagem do site sobre um quadrado de uma cor só.
2. **O vídeo:** 2 a 3 s, com o quadro base como primeiro e último quadro (pedido em `prompts.md`).
3. **Preparo:**
   ```
   node <skill>/scripts/flipbook.mjs --video giro.mp4 --saida <site>/img/giro --tirar-fundo --alinhar-a <site>/img/principal.webp --webm --interpolar 60 --largura 900
   ```
   `--webm` grava também o vídeo com transparência; `--interpolar 60` suaviza o movimento. A remoção de fundo do script resolve fundo liso e contrastante. Para cabelo, vidro, fumaça ou fundo em degradê, recorte os quadros com uma ferramenta de segmentação e entregue a pasta com `--quadros`.
4. **Na página:**
   ```html
   <div class="sobre-foto" data-giro data-video="img/giro/video.webm" data-quadros="img/giro/q-%03d.webp" data-total="72" data-fps="24">
     <img src="img/principal.webp" alt="..." data-nao-cortar>
   </div>
   ```
   Toca uma vez, cerca de um segundo depois da abertura, se a pessoa ainda estiver no topo. Navegadores que tocam WebM com transparência usam o vídeo; os demais usam os quadros. A imagem parada fica oculta enquanto a rotação toca. Capture o meio da rotação para conferir.

## 3. Profundidade que segue o ponteiro

O que está perto se move mais; o que está longe, menos.

```html
<div data-paralaxe>
  <img data-prof="6"  ...>                 <!-- fundo -->
  <img data-prof="14" data-sombra ...>     <!-- plano médio, com sombra projetada -->
  <img data-prof="40" data-desfoca ...>    <!-- frente, levemente desfocado -->
</div>
```

- `data-prof`: deslocamento em pixels quando o ponteiro vai do centro à borda. O elemento principal usa valores baixos (4 a 8).
- `data-sombra`: sombra do recorte projetada atrás, que se desloca um quarto do que o elemento se desloca. Ajuste com `--sx`, `--sy`, `--s-cor` e `--s-borrao`.
- Elementos soltos funcionam melhor espalhados um a um do que agrupados.
- Em tela de toque e com movimento reduzido, nada se move.

## 4. Palavra revelada pela rolagem

Uma camada ilustrada desce sobre uma palavra conforme a página rola. Pedir a palavra já ilustrada ao gerador não funciona: ele redesenha as letras e o encaixe se perde.

1. Capture a palavra na fonte e no tamanho usados no site, sobre fundo transparente.
2. Peça só a adição da camada sobre as letras (`prompts.md`).
3. Sobreponha o resultado à palavra do site e confira o encaixe.
4. Na página:
   ```html
   <div class="escorre" data-escorre>
     <span>AURORA</span>
     <img src="img/palavra-camada.webp" alt="">
   </div>
   ```
   O percurso é calculado para terminar antes do fim da página, sem salto. Use numa área limpa, como o fecho.

## Progresso de rolagem para o que você quiser

`data-progresso` em qualquer elemento publica `--p`, de 0 a 1, enquanto ele atravessa a tela. O CSS faz o resto: `width: calc(var(--p) * 100%)`, `rotate: calc(var(--p) * 20deg)`, `opacity: var(--p)`.

## Conferência

Além do `verificar.mjs`, capture o início, o meio e o fim de cada efeito. O objeto não pode saltar, aparecer em dobro nem mostrar resto de fundo na borda. Com movimento reduzido, a imagem parada deve estar inteira.

## Quando algo sai errado

- **A imagem parada aparece atrás da rotação:** outra regra de CSS a está reexibindo. Ela deve ser filha direta da caixa `data-giro`.
- **O elemento some atrás da seção seguinte:** dê à seção onde ele nasce `position: relative` e `z-index` maior, e tire-o de caixas com `overflow: hidden`.
- **A sequência pisca no começo:** o primeiro quadro não coincide com a imagem. Refaça com `--alinhar-a` ou gere o vídeo a partir da imagem do site.
