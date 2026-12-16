/* Estúdio de Sites — efeitos prontos, ligados por atributos no HTML. Copie efeitos.js e efeitos.css
 * pra pasta do site e inclua os dois. Cada efeito funciona sozinho; o que a página não usa, não roda.
 *
 * Regra de ouro: sem JavaScript ou com "reduzir movimento", a página já está completa e parada.
 *
 *   data-progresso   qualquer elemento: publica --p (0 a 1) conforme ele atravessa a tela. O CSS anima com isso.
 *   data-flipbook    <canvas> por cima de uma foto: a rolagem escolhe o quadro (uma transformação quadro a quadro).
 *   data-giro        caixa com a foto: toca uma vez o objeto girando (vídeo transparente ou quadros).
 *   data-paralaxe    cena em que os filhos [data-prof] seguem o ponteiro com profundidade; [data-sombra] ganha sombra na parede.
 *   data-escorre     palavra com a imagem da cobertura por cima, revelada de cima pra baixo pela rolagem.
 */
(() => {
  "use strict";
  const reduzido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const todos = (seletor, raiz = document) => Array.from(raiz.querySelectorAll(seletor));
  const limitar = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const num = (el, nome, padrao) => { const v = parseFloat(el.dataset[nome]); return Number.isFinite(v) ? v : padrao; };
  const caminho = (padrao, i) => padrao.replace(/%0?(\d*)d/, (_, n) => String(i).padStart(+n || 1, "0"));
  document.documentElement.classList.add("efeitos");
  if (reduzido) return;

  const aoRolar = []; // funções chamadas uma vez por quadro enquanto a pessoa rola
  let pedido = false;
  const rodar = () => { pedido = false; aoRolar.forEach((f) => f()); };
  const pedir = () => { if (!pedido) { pedido = true; requestAnimationFrame(rodar); } };
  addEventListener("scroll", pedir, { passive: true });
  addEventListener("resize", pedir);
  addEventListener("load", pedir);

  /* ---------- data-progresso ----------
   * 0 quando o topo do elemento entra por baixo da tela, 1 quando o fim dele sai por cima.
   * data-inicio / data-fim (frações da tela) apertam o trecho. Ex.: data-inicio="0.9" data-fim="0.3". */
  todos("[data-progresso]").forEach((el) => {
    const ini = num(el, "inicio", 1), fim = num(el, "fim", 0);
    aoRolar.push(() => {
      const r = el.getBoundingClientRect(), vh = innerHeight;
      el.style.setProperty("--p", limitar((ini * vh - r.top) / (r.height + (ini - fim) * vh)).toFixed(4));
    });
  });

  /* ---------- quadros: carrega uma sequência e desenha num canvas ---------- */
  function sequencia(padrao, total) {
    const imgs = new Array(total);
    let pedida = false, ultimo = -1;
    return {
      carregar() {
        if (pedida) return; pedida = true;
        for (let i = 0; i < total; i++) { const im = new Image(); im.decoding = "async"; im.src = caminho(padrao, i + 1); imgs[i] = im; }
      },
      pronta: (i) => imgs[i]?.complete && imgs[i].naturalWidth > 0,
      todas: () => pedida && imgs.every((im) => im.complete),
      // desenha o quadro i; se ele ainda não chegou, o mais próximo que já chegou
      desenhar(canvas, i) {
        let k = i;
        for (let d = 0; d < total && !this.pronta(k); d++) k = i - d >= 0 && this.pronta(i - d) ? i - d : Math.min(total - 1, i + d);
        if (!this.pronta(k) || k === ultimo) return;
        ultimo = k;
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(imgs[k], 0, 0, canvas.width, canvas.height);
        canvas.classList.add("desenhado");
      },
      limpar(canvas) { ultimo = -1; canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height); canvas.classList.remove("desenhado"); },
    };
  }
  const pertoDaTela = (el, f) => {
    if (!("IntersectionObserver" in window)) { f(); return; }
    const o = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { o.disconnect(); f(); } }, { rootMargin: "150% 0px" });
    o.observe(el);
  };

  /* ---------- data-flipbook ----------
   * <div class="sobre-foto">
   *   <img src="img/principal.webp" alt="..." data-nao-cortar>
   *   <canvas data-flipbook data-quadros="img/sequencia/q-%03d.webp" data-total="72" width="700" height="924"></canvas>
   * </div>
   * O relógio é a seção em volta (ou data-secao="#id"): começa quando o topo dela chega a 75% da tela
   * (data-inicio) e dura 60% da altura dela (data-curso). Desceu, avança; subiu, volta.
   * O 1º quadro tem que ser igual à foto (flipbook.mjs --alinhar-a cuida disso). */
  todos("canvas[data-flipbook]").forEach((canvas) => {
    const total = parseInt(canvas.dataset.total, 10);
    if (!canvas.dataset.quadros || !total) return;
    const secao = (canvas.dataset.secao && document.querySelector(canvas.dataset.secao)) || canvas.closest("section, header, footer") || canvas.parentElement;
    const ini = num(canvas, "inicio", 0.75), curso = num(canvas, "curso", 0.6);
    const seq = sequencia(canvas.dataset.quadros, total);
    pertoDaTela(secao, () => { seq.carregar(); pedir(); });
    aoRolar.push(() => {
      const r = secao.getBoundingClientRect();
      if (r.bottom < -innerHeight || r.top > innerHeight * 2) return;
      const p = limitar((ini * innerHeight - r.top) / Math.max(1, r.height * curso));
      seq.desenhar(canvas, Math.round(p * (total - 1)));
    });
  });

  /* ---------- data-giro ----------
   * <div class="sobre-foto" data-giro data-video="img/giro/video.webm" data-quadros="img/giro/q-%03d.webp" data-total="72" data-fps="24">
   *   <img src="img/principal.webp" alt="..." data-nao-cortar>
   * </div>
   * Toca UMA vez, ~1 s depois de a página abrir, só se a pessoa ainda está no topo. Enquanto toca, a foto
   * some (classe .girando): senão o objeto parado aparece atrás do giro. Vídeo transparente onde o
   * navegador toca (Chrome, Edge, Firefox); quadros no Safari ou quando não há data-video. */
  todos("[data-giro]").forEach((caixa) => {
    const total = parseInt(caixa.dataset.total || "0", 10), fps = num(caixa, "fps", 24);
    const safari = /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent);
    const terminar = (el) => { caixa.classList.remove("girando"); el.remove(); };
    const tocarVideo = () => {
      const v = document.createElement("video");
      Object.assign(v, { muted: true, playsInline: true, preload: "auto", src: caixa.dataset.video });
      v.setAttribute("aria-hidden", "true");
      v.addEventListener("playing", () => caixa.classList.add("girando"), { once: true });
      v.addEventListener("ended", () => terminar(v), { once: true });
      v.addEventListener("error", () => terminar(v), { once: true });
      caixa.append(v);
      v.play().catch(() => terminar(v));
    };
    const tocarQuadros = () => {
      const foto = caixa.querySelector("img");
      const canvas = document.createElement("canvas");
      canvas.width = foto?.naturalWidth || 1000; canvas.height = foto?.naturalHeight || 1320;
      canvas.setAttribute("aria-hidden", "true");
      const seq = sequencia(caixa.dataset.quadros, total);
      seq.carregar();
      const esperar = (n) => {
        if (!seq.todas()) { if (n < 80) setTimeout(() => esperar(n + 1), 100); return; } // desiste depois de 8 s
        if (scrollY > 60) return;
        caixa.append(canvas);
        const t0 = performance.now();
        const quadro = (agora) => {
          const i = Math.floor((agora - t0) / 1000 * fps);
          if (i >= total) { terminar(canvas); return; }
          seq.desenhar(canvas, i);
          if (i === 0) caixa.classList.add("girando");
          requestAnimationFrame(quadro);
        };
        requestAnimationFrame(quadro);
      };
      esperar(0);
    };
    const iniciar = () => setTimeout(() => {
      if (scrollY > 60 || document.hidden) return;
      const video = caixa.dataset.video && !safari && document.createElement("video").canPlayType('video/webm; codecs="vp9"');
      if (video) tocarVideo(); else if (caixa.dataset.quadros && total) tocarQuadros();
    }, num(caixa, "espera", 1000));
    if (document.readyState === "complete") iniciar(); else addEventListener("load", iniciar, { once: true });
  });

  /* ---------- data-paralaxe ----------
   * <div data-paralaxe>
   *   <img data-prof="8"  ...>            fundo: quase não mexe
   *   <img data-prof="40" data-desfoca>   perto da câmera: anda mais e fica um pouco desfocado
   *   <img data-prof="14" data-sombra>    com sombra na parede, que anda só 1/4 do que o objeto anda
   * </div>
   * data-prof é a distância que o objeto anda (em px) quando o ponteiro vai do centro até a borda. */
  if (matchMedia("(pointer: fine)").matches) {
    todos("[data-paralaxe]").forEach((cena) => {
      cena.addEventListener("pointermove", (e) => {
        const r = cena.getBoundingClientRect();
        cena.style.setProperty("--mx", (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
        cena.style.setProperty("--my", (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
      }, { passive: true });
      cena.addEventListener("pointerleave", () => { cena.style.setProperty("--mx", "0"); cena.style.setProperty("--my", "0"); });
    });
  }
  todos("[data-prof]").forEach((el) => {
    const d = num(el, "prof", 12);
    el.style.setProperty("--d", d);
    if (el.hasAttribute("data-desfoca")) el.style.setProperty("--desfoque", Math.min(6, d / 12).toFixed(1) + "px");
  });

  /* ---------- data-escorre ----------
   * <div class="escorre" data-escorre>
   *   <span>AURORA</span>
   *   <img src="img/palavra-cobertura.webp" alt="">   a MESMA palavra, na mesma fonte e tamanho, com a cobertura
   * </div>
   * A cobertura desce de cima pra baixo: começa quando a palavra entra na tela e termina quando ela
   * chega ao meio da tela (ou quando a página acaba, o que vier primeiro, sem salto). */
  todos("[data-escorre]").forEach((el) => {
    el.classList.add("escorrendo");
    aoRolar.push(() => {
      const r = el.getBoundingClientRect(), vh = innerHeight;
      // onde a palavra estará quando a página acabar: o efeito sempre termina até lá, sem salto
      const topoNoFim = r.top - (document.documentElement.scrollHeight - vh - scrollY);
      const curso = Math.min(vh * 0.5 + r.height * 0.5, vh * 0.95 - topoNoFim);
      const p = limitar((vh * 0.95 - r.top) / Math.max(1, curso));
      el.style.setProperty("--p", p.toFixed(4));
    });
  });

  pedir();
})();
