#!/usr/bin/env node
// Estúdio de Sites: percorre o site como um visitante, fotografa, mede e escreve um relatório.
//
//   node verificar.mjs --url http://localhost:4600 --saida verificacao
//   node verificar.mjs --url https://site-atual.com.br --saida antes
//   node verificar.mjs --url http://localhost:4600 --saida depois --comparar antes
//   --telas desktop,celular,tablet,largo   (padrão: desktop,celular)
//
// Requer Node 20+, playwright-core e sharp instalados na pasta do site, e um Chrome (do sistema,
// do Playwright ou o de CHROME_PATH). Sem sharp, roda só as fotos e as medidas de página.
//
// Em <saida>/ ficam:
//   prancha-<tela>-N.jpg         todos os passos da rolagem numa imagem numerada: comece por aqui
//   prancha-mudo-<tela>-N.jpg    os mesmos passos com as letras apagadas (a página se explica sem texto?)
//   <tela>/ e mudo-<tela>/       um PNG por passo
//   calmo/ e sem-script/         página inteira com movimento reduzido e com JavaScript desligado
//   capa-sugerida.jpg            a primeira tela em 1200x630, para a imagem de compartilhamento
//   RELATORIO.md, relatorio.json
//
// Termina com código 2 se houver falha.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { lerArgs, carregarPacote, acharChrome, contraste } from "./lib/comum.mjs";

const { opcoes } = lerArgs(process.argv.slice(2), ["url", "saida", "telas", "comparar"]);
const endereco = opcoes.url || "http://localhost:4600";
const pastaSaida = path.resolve(opcoes.saida || "verificacao");
const MEDIDAS_DE_TELA = { desktop: { width: 1440, height: 900 }, celular: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, largo: { width: 1920, height: 1080 } };
const pedidas = String(opcoes.telas || "desktop,celular").split(",").map((t) => t.trim()).filter((t) => MEDIDAS_DE_TELA[t]);
const telas = ["desktop", ...pedidas.filter((t) => t !== "desktop")];

const executavel = acharChrome();
const playwright = carregarPacote("playwright-core");
const sharp = carregarPacote("sharp");
if (!executavel) { console.error("Não encontrei um Chrome. Instale um, rode `npx playwright install chromium` ou defina CHROME_PATH."); process.exit(1); }
if (!playwright) { console.error("Instale o playwright-core na pasta do site: npm i playwright-core"); process.exit(1); }

const falhas = [], alertas = [];
const limpar = (pasta) => { rmSync(pasta, { recursive: true, force: true }); mkdirSync(pasta, { recursive: true }); };
const doisDigitos = (n) => String(n).padStart(2, "0");
const emKB = (bytes) => Math.round(bytes / 1024);

/* ------------------------------------------------------------------ *
 * Sondas: funções que rodam dentro da página
 * ------------------------------------------------------------------ */

// Elementos marcados com data-nao-cortar que estão na tela mas aparecem só em parte.
function sondaCortes() {
  const tela = { x1: 0, y1: 0, x2: window.innerWidth, y2: window.innerHeight };
  const cruzar = (a, b) => ({ x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), x2: Math.min(a.x2, b.x2), y2: Math.min(a.y2, b.y2) });
  const caixaDe = (el) => { const r = el.getBoundingClientRect(); return { x1: r.left, y1: r.top, x2: r.right, y2: r.bottom }; };
  const arquivo = (el) => { const src = el.getAttribute("src") || ""; return src.startsWith("data:") ? "" : src.split("/").pop(); };
  const rotulo = (el) => [el.localName, el.id && `#${el.id}`, arquivo(el)].filter(Boolean).join(" ");
  const resultado = [];
  for (const el of document.querySelectorAll("[data-nao-cortar]")) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const propria = caixaDe(el);
    const area = (propria.x2 - propria.x1) * (propria.y2 - propria.y1);
    if (area < 64 || propria.y2 <= 0 || propria.y1 >= tela.y2) continue;
    // na vertical só contam recortes feitos por ancestrais; sair pela borda de cima ou de baixo é rolagem normal
    let visivel = cruzar(propria, { ...tela, y1: -Infinity, y2: Infinity });
    let quemCorta = visivel.x1 > propria.x1 || visivel.x2 < propria.x2 ? "a lateral da tela" : "";
    for (let pai = el.parentElement; pai && pai !== document.body; pai = pai.parentElement) {
      const estilo = getComputedStyle(pai);
      const limite = caixaDe(pai);
      if (estilo.overflowX === "visible") { limite.x1 = -Infinity; limite.x2 = Infinity; }
      if (estilo.overflowY === "visible") { limite.y1 = -Infinity; limite.y2 = Infinity; }
      const novo = cruzar(visivel, limite);
      if (!quemCorta && (novo.x1 > visivel.x1 || novo.x2 < visivel.x2 || novo.y1 > visivel.y1 || novo.y2 < visivel.y2)) quemCorta = rotulo(pai);
      visivel = novo;
    }
    const sobra = Math.max(0, visivel.x2 - visivel.x1) * Math.max(0, visivel.y2 - visivel.y1) / area;
    if (sobra < 0.88) resultado.push({ quem: rotulo(el), por: quemCorta || "um ancestral", falta: Math.round((1 - sobra) * 100) });
  }
  return resultado;
}

// Textos à vista neste instante: posição da primeira linha, cor, tamanho e peso.
function sondaTextos() {
  const lidos = [];
  const jaVistos = new WeakSet();
  const percorrer = document.createNodeIterator(document.body, NodeFilter.SHOW_TEXT);
  for (let no = percorrer.nextNode(); no && lidos.length < 80; no = percorrer.nextNode()) {
    const dono = no.parentElement;
    const frase = no.nodeValue.replace(/\s+/g, " ").trim();
    if (!dono || frase.length < 2 || jaVistos.has(dono)) continue;
    if (dono.closest("script, style, noscript, svg, [aria-hidden=true]")) continue;
    jaVistos.add(dono);
    if (!dono.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const estilo = getComputedStyle(dono);
    const canais = (estilo.color.match(/[\d.]+/g) || []).map(Number);
    if (canais.length < 3 || (canais.length > 3 && canais[3] < 0.6)) continue;
    let opacidade = 1;
    for (let el = dono; el; el = el.parentElement) opacidade *= Number(getComputedStyle(el).opacity);
    if (opacidade < 0.75) continue;
    const trecho = document.createRange();
    trecho.selectNodeContents(no);
    const linha = [...trecho.getClientRects()].find((r) => r.width > 12 && r.height > 8 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth);
    if (!linha) continue;
    const esquerda = Math.max(0, linha.left), topo = Math.max(0, linha.top);
    const largura = Math.min(innerWidth, linha.right) - esquerda, altura = Math.min(innerHeight, linha.bottom) - topo;
    if (largura < 12 || altura < 8) continue;
    // se outro elemento cobre o meio da linha (menu fixo, por exemplo), quem lê ali não lê este texto
    const noMeio = document.elementFromPoint(esquerda + largura / 2, topo + altura / 2);
    if (noMeio && noMeio !== dono && !dono.contains(noMeio) && !noMeio.contains(dono)) continue;
    lidos.push({ frase: frase.slice(0, 48), esquerda: Math.round(esquerda), topo: Math.round(topo), largura: Math.floor(largura), altura: Math.floor(altura),
      cor: canais.slice(0, 3), tamanho: parseFloat(estilo.fontSize), peso: Number(estilo.fontWeight) || 400 });
  }
  return lidos;
}

// Retrato da página inteira: estrutura, acessibilidade básica, restos de rascunho, metadados.
function sondaPagina() {
  const todos = (seletor) => [...document.querySelectorAll(seletor)];
  const aparece = (el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 1;
  const nomeArquivo = (el) => (el.currentSrc || el.getAttribute("src") || "").split("/").pop().split("?")[0];
  const conteudo = (seletor) => (document.querySelector(seletor) || { content: "" }).content.trim();
  const textoVisivel = document.body.innerText;
  const sobraLateral = document.documentElement.scrollWidth - innerWidth;
  const atributos = todos("*").flatMap((el) => ["alt", "title", "aria-label", "content", "placeholder", "href"].map((a) => el.getAttribute(a) || "")).join(" ");
  const campos = todos("input, select, textarea").filter((c) => aparece(c) && !["hidden", "submit", "button", "reset", "image"].includes(c.type));
  const clicaveis = todos("a[href], button, [role=button]").filter(aparece);
  return {
    sobraLateral: Math.max(0, sobraLateral),
    transbordam: sobraLateral > 1 ? todos("body *").filter((el) => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 4).map((el) => el.localName + (el.id ? `#${el.id}` : "") + (typeof el.className === "string" && el.className ? `.${el.className.trim().replace(/\s+/g, ".")}` : "")) : [],
    quebradas: [...document.images].filter((i) => i.complete && !i.naturalWidth && i.getAttribute("src")).map(nomeArquivo),
    semAlt: [...document.images].filter((i) => i.getAttribute("alt") === null).map(nomeArquivo),
    superdimensionadas: [...document.images].filter((i) => aparece(i) && i.clientWidth > 40 && i.naturalWidth > 1200 && i.naturalWidth > i.clientWidth * 2.6).slice(0, 6).map((i) => `${nomeArquivo(i)} (${i.naturalWidth}px exibida em ${i.clientWidth}px)`),
    linksVazios: todos("a").filter((a) => ["", "#"].includes((a.getAttribute("href") || "").trim())).map((a) => a.innerText.trim().slice(0, 40) || "(sem texto)"),
    h1: todos("h1").length,
    porPreencher: (`${document.title} ${textoVisivel} ${atributos}`.match(/\[PREENCHER\]/g) || []).length,
    lorem: /lorem ipsum|dolor sit amet/i.test(textoVisivel),
    enderecosDeExemplo: todos("a[href]").filter((a) => /\/\/(www\.)?(exemplo|example)\.(com|org)/.test(a.href)).length,
    imagensProvisorias: [...new Set([...document.images].map(nomeArquivo).filter((n) => /^provisorio[\w-]*\.svg$/.test(n)))],
    camposSemRotulo: campos.filter((c) => !c.labels || (c.labels.length === 0 && !c.getAttribute("aria-label") && !c.getAttribute("aria-labelledby"))).length,
    semNome: clicaveis.filter((b) => !b.innerText.trim() && !b.getAttribute("aria-label") && !b.title && !b.querySelector("img[alt]:not([alt=''])")).length,
    alvosPequenos: clicaveis.filter((b) => getComputedStyle(b).display !== "inline").map((b) => ({ b, r: b.getBoundingClientRect() })).filter(({ r }) => r.width < 40 || r.height < 40).slice(0, 8).map(({ b, r }) => `"${(b.innerText || b.getAttribute("aria-label") || "").trim().slice(0, 28)}" ${Math.round(r.width)}x${Math.round(r.height)}`),
    palavras: textoVisivel.split(/\s+/).filter(Boolean).length,
    alturaEmTelas: Number((document.documentElement.scrollHeight / innerHeight).toFixed(1)),
    cls: Number((window.__sinais.cls || 0).toFixed(3)),
    meta: { titulo: document.title.trim(), descricao: conteudo("meta[name=description]"), idioma: document.documentElement.lang, viewport: Boolean(document.querySelector("meta[name=viewport]")), capa: conteudo("meta[property='og:image']"), icone: Boolean(document.querySelector("link[rel~=icon]")) },
  };
}

// O elemento em foco muda de aparência quando recebe o foco?
function sondaFoco() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const retrato = () => { const e = getComputedStyle(el); return [e.outlineStyle, e.outlineWidth, e.outlineColor, e.boxShadow, e.backgroundColor, e.borderColor, e.textDecorationLine, e.color].join("/"); };
  const focado = retrato();
  el.blur();
  const solto = retrato();
  el.focus({ preventScroll: true });
  return focado === solto ? (el.innerText || el.getAttribute("aria-label") || el.localName).trim().slice(0, 28) : null;
}

const INSTRUMENTOS = `
  window.__sinais = { lcp: 0, cls: 0 };
  try {
    new PerformanceObserver((lista) => { window.__sinais.lcp = lista.getEntries().at(-1).startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((lista) => { for (const e of lista.getEntries()) if (!e.hadRecentInput) window.__sinais.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  } catch (erro) {}
`;
// Deixa as letras invisíveis sem mexer na cor calculada: a cor ainda pode ser lida, e ícones que herdam a cor do texto continuam à vista.
const LETRAS_INVISIVEIS = `
  * , *::before, *::after, ::placeholder { -webkit-text-fill-color: transparent !important; text-shadow: none !important; -webkit-text-stroke-width: 0 !important; text-decoration-color: transparent !important; }
  svg text { fill-opacity: 0 !important; stroke-opacity: 0 !important; }
`;

/* ------------------------------------------------------------------ *
 * Visitas
 * ------------------------------------------------------------------ */

async function abrirPagina(navegador, etiqueta, contextoExtra, trafego) {
  const contexto = await navegador.newContext({ deviceScaleFactor: 1, ...contextoExtra });
  await contexto.addInitScript(INSTRUMENTOS);
  const pagina = await contexto.newPage();
  pagina.on("pageerror", (erro) => falhas.push(`${etiqueta}: erro de script: ${String(erro.message).slice(0, 180)}`));
  pagina.on("console", (mensagem) => {
    if (mensagem.type() === "error" && !/favicon/.test(mensagem.location().url || "")) falhas.push(`${etiqueta}: erro no console: ${mensagem.text().slice(0, 180)}`);
  });
  if (trafego) {
    pagina.on("response", async (resposta) => {
      const corpo = await resposta.body().catch(() => null);
      if (corpo) trafego.push({ nome: resposta.url().split("/").pop().split("?")[0] || "/", tipo: resposta.request().resourceType(), bytes: corpo.length });
    });
  }
  await pagina.goto(endereco, { waitUntil: "domcontentloaded", timeout: 60000 });
  await pagina.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  await pagina.waitForTimeout(2500);
  return { contexto, pagina };
}

async function contrastesBaixos(textos, fotoMuda, tela) {
  const baixos = [];
  for (const t of textos) {
    const regiao = { left: Math.min(t.esquerda, tela.width - 4), top: Math.min(t.topo, tela.height - 4) };
    regiao.width = Math.max(4, Math.min(t.largura, tela.width - regiao.left));
    regiao.height = Math.max(4, Math.min(t.altura, tela.height - regiao.top));
    const amostra = await sharp(fotoMuda).extract(regiao).resize(8, 4, { fit: "fill" }).removeAlpha().raw().toBuffer().catch(() => null);
    if (!amostra) continue;
    const taxas = [];
    for (let i = 0; i < amostra.length; i += 3) taxas.push(contraste(t.cor, [amostra[i], amostra[i + 1], amostra[i + 2]]));
    const tipica = taxas.sort((a, b) => a - b)[taxas.length >> 1];
    const exigido = t.tamanho >= 24 || (t.tamanho >= 18.66 && t.peso >= 700) ? 3 : 4.5;
    if (tipica < exigido) baixos.push({ frase: t.frase, taxa: Number(tipica.toFixed(1)), exigido, tamanho: Math.round(t.tamanho) });
  }
  return baixos;
}

async function percorrer(navegador, nomeTela) {
  const tela = MEDIDAS_DE_TELA[nomeTela];
  const trafego = [];
  const { contexto, pagina } = await abrirPagina(navegador, nomeTela, { viewport: tela }, trafego);
  const pastaFotos = path.join(pastaSaida, nomeTela), pastaMudas = path.join(pastaSaida, `mudo-${nomeTela}`);
  limpar(pastaFotos); limpar(pastaMudas);

  const bytesNaChegada = trafego.reduce((soma, t) => soma + t.bytes, 0);
  const lcp = Math.round(await pagina.evaluate(() => window.__sinais.lcp)); // lido antes de rolar; depois o valor continua mudando
  const alturaPagina = await pagina.evaluate(() => document.documentElement.scrollHeight);
  const avanco = Math.round(tela.height / 2);
  const passos = Math.min(90, 1 + Math.max(0, Math.ceil((alturaPagina - tela.height) / avanco)));

  const fotos = [], mudas = [], iguais = [], piorContraste = new Map(), cortes = new Map();
  let assinaturaAnterior = null;
  for (let n = 1; n <= passos; n++) {
    await pagina.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), (n - 1) * avanco);
    await pagina.waitForTimeout(650);
    const foto = await pagina.screenshot({ path: path.join(pastaFotos, `passo-${doisDigitos(n)}.png`) });
    fotos.push(foto);
    for (const c of await pagina.evaluate(sondaCortes)) {
      if (!cortes.has(c.quem)) cortes.set(c.quem, `${nomeTela}, passo ${doisDigitos(n)}: ${c.quem} aparece cortado em ${c.falta}% por ${c.por}`);
    }
    const folha = await pagina.addStyleTag({ content: LETRAS_INVISIVEIS });
    await pagina.waitForTimeout(250);
    const muda = await pagina.screenshot({ path: path.join(pastaMudas, `passo-${doisDigitos(n)}.png`) });
    mudas.push(muda);
    // os textos são lidos no mesmo instante da foto muda, para a cor amostrada ser a que está atrás deles
    const textos = sharp ? await pagina.evaluate(sondaTextos) : [];
    await folha.evaluate((estilo) => estilo.remove());
    if (!sharp) continue;
    for (const b of await contrastesBaixos(textos, muda, tela)) {
      const guardado = piorContraste.get(b.frase);
      if (!guardado || b.taxa < guardado.taxa) piorContraste.set(b.frase, { ...b, passo: doisDigitos(n) });
    }
    const assinatura = await sharp(foto).resize(48, 30, { fit: "fill" }).greyscale().raw().toBuffer();
    if (assinaturaAnterior && n < passos) {
      let diferenca = 0;
      for (let i = 0; i < assinatura.length; i++) diferenca += Math.abs(assinatura[i] - assinaturaAnterior[i]);
      if (diferenca / assinatura.length < 1.1) iguais.push(`${doisDigitos(n - 1)} e ${doisDigitos(n)}`);
    }
    assinaturaAnterior = assinatura;
  }
  falhas.push(...cortes.values());
  const retrato = await pagina.evaluate(sondaPagina);

  const focoInvisivel = new Set();
  if (nomeTela === "desktop") {
    await pagina.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    for (let i = 0; i < 24; i++) {
      await pagina.keyboard.press("Tab");
      const semSinal = await pagina.evaluate(sondaFoco);
      if (semSinal) focoInvisivel.add(semSinal);
    }
  }
  await contexto.close();
  return { nomeTela, tela, passos, fotos, mudas, iguais, retrato, lcp, trafego, bytesNaChegada,
    contraste: [...piorContraste.values()].sort((a, b) => a.taxa - b.taxa), focoInvisivel: [...focoInvisivel] };
}

async function fotografarInteira(navegador, etiqueta, contextoExtra) {
  const { contexto, pagina } = await abrirPagina(navegador, etiqueta, { viewport: MEDIDAS_DE_TELA.desktop, ...contextoExtra });
  limpar(path.join(pastaSaida, etiqueta));
  await pagina.screenshot({ path: path.join(pastaSaida, etiqueta, "pagina.png"), fullPage: true });
  const palavras = await pagina.evaluate(() => document.body.innerText.split(/\s+/).filter(Boolean).length);
  await contexto.close();
  return palavras;
}

// Prancha: miniaturas numeradas dos passos, 16 por imagem.
async function montarPranchas(fotos, prefixo, tela) {
  if (!sharp) return [];
  const estreita = tela.width < 700;
  const porLinha = estreita ? 8 : 4, largura = estreita ? 200 : 400, altura = Math.round(largura * tela.height / tela.width);
  const vao = 6, etiqueta = 26, nomes = [];
  for (let primeiro = 0; primeiro < fotos.length; primeiro += 16) {
    const grupo = fotos.slice(primeiro, primeiro + 16);
    const camadas = [];
    for (const [i, foto] of grupo.entries()) {
      const left = vao + (i % porLinha) * (largura + vao), top = vao + Math.floor(i / porLinha) * (altura + etiqueta + vao);
      const numero = doisDigitos(primeiro + i + 1);
      camadas.push({ left, top, input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${largura}" height="${etiqueta}"><rect width="${largura}" height="${etiqueta}" fill="#101418"/><text x="8" y="19" font-family="sans-serif" font-size="16" font-weight="bold" fill="#7CF29A">${numero}</text></svg>`) });
      camadas.push({ left, top: top + etiqueta, input: await sharp(foto).resize(largura, altura).png().toBuffer() });
    }
    const linhas = Math.ceil(grupo.length / porLinha);
    const nome = `${prefixo}-${primeiro / 16 + 1}.jpg`;
    await sharp({ create: { width: vao + porLinha * (largura + vao), height: vao + linhas * (altura + etiqueta + vao), channels: 3, background: "#30343A" } })
      .composite(camadas).jpeg({ quality: 82 }).toFile(path.join(pastaSaida, nome));
    nomes.push(nome);
  }
  return nomes;
}

/* ------------------------------------------------------------------ *
 * Execução
 * ------------------------------------------------------------------ */

console.log(`Percorrendo ${endereco} em ${telas.join(", ")}`);
mkdirSync(pastaSaida, { recursive: true });
const navegador = await playwright.chromium.launch({ executablePath: executavel, headless: true });
const visitas = [], pranchas = [];
let palavrasCalmo = 0, palavrasSemScript = 0;
try {
  for (const nomeTela of telas) {
    const v = await percorrer(navegador, nomeTela);
    pranchas.push(...await montarPranchas(v.fotos, `prancha-${nomeTela}`, v.tela), ...await montarPranchas(v.mudas, `prancha-mudo-${nomeTela}`, v.tela));
    if (nomeTela === "desktop" && sharp) {
      await sharp(v.fotos[0]).resize({ width: 1200 }).extract({ left: 0, top: 0, width: 1200, height: 630 }).jpeg({ quality: 86 }).toFile(path.join(pastaSaida, "capa-sugerida.jpg"));
    }
    delete v.fotos; delete v.mudas;
    visitas.push(v);
  }
  palavrasCalmo = await fotografarInteira(navegador, "calmo", { reducedMotion: "reduce" });
  palavrasSemScript = await fotografarInteira(navegador, "sem-script", { javaScriptEnabled: false });
} finally {
  await navegador.close();
}

/* ------------------------------------------------------------------ *
 * Leitura dos resultados
 * ------------------------------------------------------------------ */

const principal = visitas[0];
const pg = principal.retrato;

for (const v of visitas) {
  const r = v.retrato, onde = v.nomeTela;
  if (r.sobraLateral > 1) falhas.push(`${onde}: a página rola ${r.sobraLateral}px para o lado (${r.transbordam.join(", ") || "origem não identificada"})`);
  for (const nome of r.quebradas) falhas.push(`${onde}: imagem que não carrega: ${nome}`);
  if (r.cls > 0.1) falhas.push(`${onde}: o conteúdo se desloca durante o carregamento (CLS ${r.cls}, limite 0,1). Reserve o espaço de imagens e fontes.`);
  if (v.lcp > 2500) alertas.push(`${onde}: o maior elemento da primeira tela aparece em ${v.lcp} ms (limite 2500; em servidor local o número real tende a ser pior)`);
  for (const c of v.contraste.slice(0, 10)) alertas.push(`${onde}, passo ${c.passo}: contraste ${c.taxa}:1 em "${c.frase}" (${c.tamanho}px pede ${c.exigido}:1)`);
  if (v.contraste.length > 10) alertas.push(`${onde}: outros ${v.contraste.length - 10} textos com contraste baixo, listados em relatorio.json`);
  if (v.iguais.length) alertas.push(`${onde}: nada muda entre os passos ${v.iguais.join("; ")}. Quem rola ali não vê novidade.`);
  if (onde === "celular" && r.alvosPequenos.length) alertas.push(`celular: alvos de toque menores que 40px: ${r.alvosPequenos.join(", ")}`);
}
if (pg.semAlt.length) falhas.push(`${pg.semAlt.length} imagem(ns) sem atributo alt (decorativa usa alt=""): ${pg.semAlt.slice(0, 5).join(", ")}`);
if (pg.linksVazios.length) falhas.push(`links que não levam a lugar nenhum: ${pg.linksVazios.join(", ")}`);
if (pg.h1 !== 1) falhas.push(`a página tem ${pg.h1} elementos h1; deve ter exatamente um`);
if (pg.porPreencher) falhas.push(`${pg.porPreencher} marcação(ões) [PREENCHER] ainda na página`);
if (pg.lorem) falhas.push("texto de preenchimento (lorem ipsum) na página");
if (pg.enderecosDeExemplo) falhas.push(`${pg.enderecosDeExemplo} link(s) apontam para um domínio de exemplo`);
if (pg.imagensProvisorias.length) falhas.push(`imagem provisória do esqueleto ainda em uso: ${pg.imagensProvisorias.join(", ")}`);
if (pg.camposSemRotulo) falhas.push(`${pg.camposSemRotulo} campo(s) de formulário sem rótulo`);
if (pg.semNome) falhas.push(`${pg.semNome} botão(ões) ou link(s) sem nome acessível`);
if (!pg.meta.titulo) falhas.push("falta o <title>");
if (!pg.meta.viewport) falhas.push("falta a meta viewport");
if (!pg.meta.descricao) alertas.push("falta a meta description");
if (!pg.meta.idioma) alertas.push("falta o atributo lang no <html>");
if (!pg.meta.capa) alertas.push("falta og:image; há uma sugestão em capa-sugerida.jpg");
if (!pg.meta.icone) alertas.push("falta o ícone da aba");
if (principal.focoInvisivel.length) alertas.push(`navegando com Tab, o foco não fica visível em: ${principal.focoInvisivel.join(", ")}`);
if (pg.superdimensionadas.length) alertas.push(`imagens muito maiores do que o espaço que ocupam: ${pg.superdimensionadas.join(", ")}`);
if (palavrasSemScript < palavrasCalmo * 0.85) alertas.push(`com JavaScript desligado aparecem ${palavrasSemScript} de ${palavrasCalmo} palavras: o conteúdo deve estar no HTML`);
if (!sharp) alertas.push("sem o pacote sharp não há pranchas, contraste nem detecção de trecho sem mudança (npm i sharp)");

const bytesTotais = principal.trafego.reduce((soma, t) => soma + t.bytes, 0);
const porTipo = {};
for (const t of principal.trafego) porTipo[t.tipo] = (porTipo[t.tipo] || 0) + t.bytes;
const maisPesados = [...principal.trafego].sort((a, b) => b.bytes - a.bytes).slice(0, 5);
if (principal.bytesNaChegada > 2500 * 1024) alertas.push(`a chegada baixa ${emKB(principal.bytesNaChegada)} KB antes de qualquer rolagem (alvo: 2500 KB). Adie o que fica abaixo da primeira tela.`);
if (bytesTotais > 8000 * 1024) alertas.push(`a página soma ${emKB(bytesTotais)} KB (alvo: 8000 KB)`);
for (const t of principal.trafego.filter((t) => t.tipo === "image" && t.bytes > 450 * 1024).slice(0, 6)) alertas.push(`imagem pesada: ${t.nome.slice(0, 60)} com ${emKB(t.bytes)} KB (alvo: 450 KB)`);

const somaDe = (campo) => visitas.reduce((soma, v) => soma + v[campo].length, 0);
const celular = visitas.find((v) => v.nomeTela === "celular");
const numeros = {
  falhas: falhas.length, alertas: alertas.length, pesoKB: emKB(bytesTotais), pesoChegadaKB: emKB(principal.bytesNaChegada),
  lcpMs: principal.lcp, cls: pg.cls, contrasteBaixo: somaDe("contraste"), trechosSemMudanca: somaDe("iguais"),
  telasDeAltura: pg.alturaEmTelas, telasDeAlturaCelular: celular ? celular.retrato.alturaEmTelas : null,
};

let tabelaComparativa = [];
if (opcoes.comparar) {
  try {
    const antes = JSON.parse(readFileSync(path.join(path.resolve(opcoes.comparar), "relatorio.json"), "utf8")).numeros;
    const linhas = [["Falhas", "falhas"], ["Alertas", "alertas"], ["Peso total (KB)", "pesoKB"], ["Peso na chegada (KB)", "pesoChegadaKB"], ["LCP (ms)", "lcpMs"], ["CLS", "cls"], ["Textos com contraste baixo", "contrasteBaixo"], ["Trechos sem mudança", "trechosSemMudanca"]]
      .filter(([, chave]) => antes[chave] != null && numeros[chave] != null)
      .map(([nome, chave]) => `| ${nome} | ${antes[chave]} | ${numeros[chave]} | ${numeros[chave] === antes[chave] ? "igual" : numeros[chave] < antes[chave] ? "melhor" : "PIOR"} |`);
    tabelaComparativa = ["## Antes e depois", "", `Base de comparação: ${opcoes.comparar}`, "", "| Medida | Antes | Depois | Resultado |", "|---|---|---|---|", ...linhas, ""];
  } catch (erro) {
    alertas.push(`comparação com "${opcoes.comparar}" não foi possível: ${erro.message}`);
  }
}

const itens = (lista) => (lista.length ? lista.map((linha) => `- ${linha}`) : ["- nada encontrado"]);
const relatorio = [
  "# Verificação do site",
  "",
  `${endereco} · ${new Date().toLocaleString("pt-BR")}`,
  "",
  "## O que foi percorrido",
  ...visitas.map((v) => `- ${v.nomeTela} (${v.tela.width}x${v.tela.height}): ${v.passos} passos, página com ${v.retrato.alturaEmTelas} telas de altura`),
  "- calmo/ (movimento reduzido) e sem-script/ (JavaScript desligado): página inteira",
  pranchas.length ? `- pranchas: ${pranchas.join(", ")}` : "- pranchas não geradas (falta o sharp)",
  "",
  "## Falhas",
  ...itens(falhas),
  "",
  "## Alertas",
  ...itens(alertas),
  "",
  "## Números",
  `- Peso: ${emKB(bytesTotais)} KB, sendo ${emKB(principal.bytesNaChegada)} KB na chegada (${Object.entries(porTipo).map(([tipo, bytes]) => `${tipo} ${emKB(bytes)}`).join(", ")})`,
  `- Arquivos mais pesados: ${maisPesados.map((t) => `${t.nome.slice(0, 40)} ${emKB(t.bytes)} KB`).join(", ")}`,
  `- LCP ${principal.lcp} ms, CLS ${pg.cls}`,
  `- Título: "${pg.meta.titulo.slice(0, 70)}". Descrição: ${pg.meta.descricao ? `"${pg.meta.descricao.slice(0, 90)}"` : "ausente"}. Idioma: ${pg.meta.idioma || "ausente"}`,
  "",
  ...tabelaComparativa,
  "## Para conferir com os olhos",
  "Abra as pranchas primeiro e o PNG de um passo só quando a prancha ou este relatório apontarem algo.",
  "- prancha-mudo: sem as letras, ainda se percebe do que é o site e o que ele pede ao visitante?",
  "- prancha-desktop: a primeira tela diz o que é, para quem e qual o próximo passo? Cada seção tem um assunto e um ponto de atenção?",
  "- prancha-celular: a composição foi pensada para o celular, com a chamada à vista e texto legível sem ampliar?",
  "- Algo sobreposto, espremido ou cortado pela borda?",
  "- Todo nome, número, preço e depoimento consta dos fatos registrados no PROJETO.md?",
  "- calmo/ e sem-script/: o conteúdo inteiro está lá e se lê?",
].join("\n");

writeFileSync(path.join(pastaSaida, "RELATORIO.md"), relatorio);
writeFileSync(path.join(pastaSaida, "relatorio.json"), JSON.stringify({
  endereco, quando: new Date().toISOString(), numeros, falhas, alertas, pranchas, meta: pg.meta,
  contraste: Object.fromEntries(visitas.map((v) => [v.nomeTela, v.contraste])),
  semMudanca: Object.fromEntries(visitas.map((v) => [v.nomeTela, v.iguais])),
}, null, 2));
console.log(relatorio);
console.log(`\nArquivos em ${pastaSaida}`);
if (falhas.length) process.exitCode = 2;
