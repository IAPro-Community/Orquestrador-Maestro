# Pedidos para imagem e vídeo

Modelos de pedido para adaptar. Substitua o que está entre [COLCHETES] e corte o que não serve ao caso. Os pedidos estão em inglês porque os modelos de imagem e vídeo costumam segui-los melhor assim; teste em português se preferir.

## Princípios

- **Comece pelo que fica igual.** Câmera, luz, fundo, escala e posição vêm antes da mudança pedida.
- **Dê começo e fim.** Em vídeo e em sequência, descreva o estado inicial e o final, não "anime isto".
- **Edite em vez de recriar** quando duas imagens vão ocupar o mesmo lugar no site: a edição preserva o enquadramento.
- **Feche a porta para invenção.** Em toda imagem de marca real, diga que nada pode aparecer além do que existe na referência.
- **Um assunto por imagem.** Pedido com três ideias devolve três ideias pela metade.

## Imagem

**Objeto principal recortado, a partir de foto real**
> Recreate the object in the attached reference photo as a clean studio shot. Match its shape, proportions, colors, logo and every printed element exactly; add nothing that is not in the reference (no badges, no ratings, no extra text). [Three-quarter front view, camera slightly above.] Even, soft key light from the top left. Entire object inside the frame with empty space on every side. Transparent background, hard clean edge, no shadow, no glow, no surface under it.

**Mesma tomada, outra versão (cor, sabor, modelo)**
> Image 1 is the master shot: keep its camera angle, lighting, scale and framing unchanged. Image 2 shows the [VERSÃO] version of the same object. Produce the master shot again with the object in the [VERSÃO] version, faithful to image 2. Transparent background, hard clean edge, no shadow.

**Mesmo objeto em outro estado (aberto, ligado, cheio, depois)**
> Edit this image and change only one thing: [the laptop lid is now open and the screen shows a soft neutral glow]. The object stays in the same position, at the same size, under the same light. Everything not mentioned stays pixel-identical. Transparent background.

**Remover algo que o modelo inventou**
> Edit this image. Delete [the small silver sticker in the lower left corner] and continue the surrounding surface over that spot. Change nothing else.

**Elemento solto (ingrediente, peça, ferramenta)**
> A single [coffee bean], studio macro photo, slightly rotated, suspended with nothing around it. Soft key light from the top left. Whole element inside the frame with empty space on every side. Transparent background, hard clean edge, no shadow.

**Vários elementos pequenos de uma vez, para recortar depois**
> A grid of [10] separate [coffee beans], each one visibly different in shape and rotation, evenly spaced with clear gaps, none touching. Same soft top-left light on all. Transparent background.

**Série com a mesma linguagem (etapas de um serviço, áreas de um lugar)**
> Take only the visual language from the attached image: viewing angle, level of detail, palette and light. In that same language, draw [the reception area of the studio]. Do not copy the subject of the attached image.

**Cena com fundo (lugar, ambiente, trabalho em andamento)**
> Documentary-style photo of [a bicycle repair bench mid-job], [late afternoon window light from the right], [worn wood, steel tools, one bright accent color]. 35mm lens at eye level, shallow depth of field. No people facing the camera, no lettering, no logos. The attached photos show the real place: stay faithful to it.

Pessoas: use fotos reais de equipe e clientes. Se a cena precisa de presença humana, peça mãos trabalhando ou alguém de costas, com o trabalho como assunto.

**Camada sobre uma palavra (para o efeito de texto revelado)**
> This image is a word set in a specific typeface. Do not redraw, move or recolor the letters. Add [melting snow] resting on the top edges of the letters and running down a little. Transparent background.

**Interface de software:** não gere. Use capturas reais do produto; imagem gerada inventa telas que não existem.

## Vídeo

Sempre com primeiro e último quadro definidos, clipe curto (2 a 4 s), sem áudio, fundo de uma cor só que contraste com o objeto. Faça um rascunho barato antes da versão final.

**Uma ação sobre o objeto parado.** Primeiro quadro: a imagem do site. Último quadro: a edição dela no estado final.
> Static tripod shot. The [glass bottle] never moves, never changes size. Action: [clear water rises inside the bottle from empty to full, with small bubbles, and settles exactly as shown in the final frame]. The background is a flat [deep green] and stays uniform from start to end: no gradient, no floor line, no cast shadow, no flicker. Every printed detail on the object stays sharp. No hands, no captions, no camera cut.

**Rotação curta que volta ao início.** Primeiro e último quadro: a mesma imagem.
> Static tripod shot of the [ceramic mug] centered on a flat [deep green] background. The object rotates in place around its vertical axis, about a quarter turn to one side, then returns smoothly to the exact starting pose. No drift, no tilt, no zoom, constant lighting. Printed details remain readable throughout. Nothing else enters the frame.

**Partes que se separam.** Primeiro quadro: o objeto montado. Último: a edição com as partes afastadas.
> Static tripod shot. The [headphone] comes apart along one axis: [the cushion, the driver and the outer shell] slide away from each other at an even pace and hold still in the positions of the final frame. No rotation, no scaling. Flat [light grey] background, unchanged throughout. No hands, no captions.

O primeiro e o último quadro iguais aos do site evitam o salto na troca entre imagem e animação. O fundo de uma cor só é o que permite removê-lo depois (`flipbook.mjs --tirar-fundo`).

## Instruções para o agente que monta a página

- **Elemento que percorre a seção:** "É um único elemento. No início da seção ele está em [posição A]; no fim, em [posição B]. A posição depende só da rolagem."
- **Profundidade:** "[Elemento de fundo] quase não se move. [Elemento de frente] está perto da câmera: move-se mais e fica levemente desfocado."
- **Prova:** "Antes de mostrar o resultado, capture o início, o meio e o fim do efeito e confira os três."
