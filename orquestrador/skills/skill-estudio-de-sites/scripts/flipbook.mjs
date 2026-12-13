#!/usr/bin/env node
/* Estúdio de Sites — transforma um vídeo em quadros prontos pro site (flipbook) e, se pedido,
 * tira o fundo liso, alinha os quadros à foto que já está no site e gera o WebM transparente.
 *
 * Uso:
 *   node flipbook.mjs --video encher.mp4 --saida site/img/encher
 *   node flipbook.mjs --video giro.mp4 --saida site/img/giro --tirar-fundo --alinhar-a site/img/principal.webp --webm
 *   node flipbook.mjs --quadros pasta-com-pngs --saida site/img/encher
 *
 * Opções:
 *   --fps 24            quadros por segundo tirados do vídeo (padrão 24)
 *   --interpolar 60     cria quadros intermediários até esse fps (mais fluido, mais pesado)
 *   --max 90            no máximo N quadros (escolhidos por igual ao longo do vídeo)
 *   --largura 900       largura final de cada quadro em pixels (padrão: a do vídeo, ou a da foto alinhada)
 *   --tirar-fundo       tira o fundo liso (a cor dos cantos). Gere o vídeo num fundo de UMA cor que contraste com o produto
 *   --cor #0B2E7A       cor do fundo, se os cantos não servirem de amostra
 *   --tolerancia 26     quão parecido com o fundo ainda é fundo (suba se sobrar fundo, desça se comer o produto)
 *   --alinhar-a foto    põe cada quadro na mesma tela da foto do site (mesmo tamanho, produto no mesmo lugar),
 *                       medindo o produto no 1º quadro. Precisa de quadros sem fundo (use junto com --tirar-fundo)
 *   --webm              gera também video.webm com transparência (VP9), pra tocar sozinho no Chrome/Edge/Firefox
 *   --qualidade 80      qualidade do WebP
 *
 * Gera em <saida>/: q-001.webp ..., manifesto.json e conferir.jpg (primeiro, meio e último quadro sobre
 * AMARELO, onde qualquer resto de fundo ou contorno aparece; se houver --alinhar-a, a foto vem ao lado).
 * Precisa: ffmpeg (pra ler vídeo) e o pacote sharp.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { lerArgs, exigirSharp, lerRGBA, caixaAlfa, chaveDeCor, deHex, hex } from "./lib/comum.mjs";

const { opcoes } = lerArgs(process.argv.slice(2), ["video", "quadros", "saida", "fps", "interpolar", "max", "largura", "cor", "tolerancia", "alinhar-a", "qualidade"]);
if ((!opcoes.video && !opcoes.quadros) || !opcoes.saida) {
  console.error("Uso: node flipbook.mjs --video <arquivo> --saida <pasta> [--tirar-fundo] [--alinhar-a foto] [--webm] [--max N] [--largura px]");
  process.exit(1);
}
const saida = path.resolve(opcoes.saida);
const sharp = exigirSharp([saida, path.dirname(saida)]);
const fps = parseFloat(opcoes.fps ?? "24");
const qualidade = parseInt(opcoes.qualidade ?? "80", 10);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "flipbook-"));

function ffmpeg(args, oQue) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { encoding: "utf8" });
  if (r.error) { console.error("Não achei o ffmpeg. Instale em ffmpeg.org (ele lê o vídeo e gera o WebM)."); process.exit(1); }
  if (r.status !== 0) { console.error(`O ffmpeg falhou ao ${oQue}:\n${r.stderr.slice(0, 600)}`); process.exit(1); }
}

/* ---------- 1. os quadros de origem ---------- */
let origem;
let fpsFinal = fps;
if (opcoes.video) {
  const video = path.resolve(opcoes.video);
  if (!fs.existsSync(video)) { console.error(`Não achei o vídeo: ${video}`); process.exit(1); }
  const filtro = opcoes.interpolar ? `minterpolate=fps=${parseFloat(opcoes.interpolar)}:mi_mode=mci:mc_mode=aobmc:vsbmc=1` : `fps=${fps}`;
  if (opcoes.interpolar) fpsFinal = parseFloat(opcoes.interpolar);
  ffmpeg(["-i", video, "-vf", filtro, path.join(temp, "f-%05d.png")], "cortar o vídeo em quadros");
  origem = temp;
} else {
  origem = path.resolve(opcoes.quadros);
}
let quadros = fs.readdirSync(origem).filter((f) => /\.(png|webp|jpe?g)$/i.test(f)).sort().map((f) => path.join(origem, f));
if (!quadros.length) { console.error("Nenhum quadro encontrado."); process.exit(1); }
const totalOrigem = quadros.length;
const max = parseInt(opcoes.max ?? "0", 10);
if (max > 1 && quadros.length > max) {
  quadros = Array.from({ length: max }, (_, i) => quadros[Math.round(i * (totalOrigem - 1) / (max - 1))]);
  fpsFinal = +(fpsFinal * max / totalOrigem).toFixed(2);
}

/* ---------- 2. preparar cada quadro ---------- */
const corFixa = opcoes.cor ? deHex(opcoes.cor) : null;
const tolerancia = parseFloat(opcoes.tolerancia ?? "26");
let corUsada = null;
async function preparar(arquivo) {
  let img = await lerRGBA(sharp, arquivo);
  if (opcoes["tirar-fundo"]) {
    // a cor do fundo é medida no 1º quadro e vale pra todos: o recorte não "respira" de um quadro pro outro
    const r = chaveDeCor(img, { cor: corFixa ?? corUsada, tolerancia });
    corUsada = corUsada ?? r.cor;
    img = r;
  }
  return img;
}
const emSharp = (img) => sharp(img.data, { raw: { width: img.w, height: img.h, channels: 4 } });

// alinhamento: mede o produto no 1º quadro e na foto; o mesmo ajuste vale pra todos os quadros
let ajuste = null, fotoAlvo = null;
const primeiro = await preparar(quadros[0]);
if (opcoes["alinhar-a"]) {
  fotoAlvo = path.resolve(opcoes["alinhar-a"]);
  if (!fs.existsSync(fotoAlvo)) { console.error(`Não achei a foto: ${fotoAlvo}`); process.exit(1); }
  const foto = await lerRGBA(sharp, fotoAlvo);
  const cf = caixaAlfa(foto, 128), cq = caixaAlfa(primeiro, 128);
  if (!cf || !cq) { console.error("Não consegui medir o produto (a foto ou o quadro está vazio)."); process.exit(1); }
  if (cq.width > primeiro.w * 0.97 && cq.height > primeiro.h * 0.97) {
    console.error("O 1º quadro não tem fundo transparente: não dá pra medir o produto. Use --tirar-fundo (vídeo de fundo liso) junto com --alinhar-a.");
    process.exit(1);
  }
  const escala = cf.width / cq.width;
  ajuste = { escala, w: foto.w, h: foto.h, x: Math.round(cf.left - cq.left * escala), y: Math.round(cf.top + cf.height - (cq.top + cq.height) * escala) };
  const difAltura = Math.abs(cq.height * escala - cf.height) / cf.height;
  console.log(`Alinhamento: produto do vídeo ${cq.width}x${cq.height}, da foto ${cf.width}x${cf.height} → escala ${escala.toFixed(4)}, deslocamento ${ajuste.x},${ajuste.y}.`);
  if (difAltura > 0.03) console.log(`ATENÇÃO: depois de igualar a largura, a altura ainda difere ${(difAltura * 100).toFixed(1)}%. O 1º quadro do vídeo não é a mesma foto do site: o produto vai pular na troca. Refaça o vídeo com a foto do site como primeiro e último quadro.`);
}

async function finalizar(img) {
  let s = emSharp(img), w = img.w, h = img.h;
  if (ajuste) {
    const lw = Math.round(img.w * ajuste.escala), lh = Math.round(img.h * ajuste.escala);
    const redim = await s.resize(lw, lh, { kernel: "lanczos3", fit: "fill" }).png().toBuffer();
    // só a parte que cabe na tela da foto
    const sx = Math.max(0, -ajuste.x), sy = Math.max(0, -ajuste.y);
    const dx = Math.max(0, ajuste.x), dy = Math.max(0, ajuste.y);
    const cw = Math.min(lw - sx, ajuste.w - dx), ch = Math.min(lh - sy, ajuste.h - dy);
    const parte = await sharp(redim).extract({ left: sx, top: sy, width: cw, height: ch }).png().toBuffer();
    s = sharp(await sharp({ create: { width: ajuste.w, height: ajuste.h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: parte, left: dx, top: dy }]).png().toBuffer());
    w = ajuste.w; h = ajuste.h;
  }
  const largura = parseInt(opcoes.largura ?? "0", 10);
  if (largura > 0 && largura < w) { h = Math.round(h * largura / w); w = largura; s = s.resize(w, h, { kernel: "lanczos3" }); }
  return { png: await s.png().toBuffer(), w, h };
}

/* ---------- 3. escrever ---------- */
fs.mkdirSync(saida, { recursive: true });
fs.readdirSync(saida).filter((f) => /^q-\d+\.webp$/.test(f)).forEach((f) => fs.rmSync(path.join(saida, f)));
const pastaPng = opcoes.webm ? fs.mkdtempSync(path.join(os.tmpdir(), "flipbook-png-")) : null;
let bytes = 0, dims = null;
const amostras = {};
for (let i = 0; i < quadros.length; i++) {
  const img = i === 0 ? primeiro : await preparar(quadros[i]);
  const f = await finalizar(img);
  dims = dims ?? { w: f.w, h: f.h };
  const nome = `q-${String(i + 1).padStart(3, "0")}.webp`;
  const info = await sharp(f.png).webp({ quality: qualidade, effort: 5, alphaQuality: 90 }).toFile(path.join(saida, nome));
  bytes += info.size;
  if (pastaPng) fs.writeFileSync(path.join(pastaPng, `p-${String(i + 1).padStart(5, "0")}.png`), f.png);
  if (i === 0 || i === quadros.length >> 1 || i === quadros.length - 1) amostras[i] = f.png;
  if ((i + 1) % 20 === 0) console.log(`  ${i + 1}/${quadros.length} quadros`);
}

let webm = null;
if (pastaPng) {
  webm = path.join(saida, "video.webm");
  ffmpeg(["-framerate", String(fpsFinal), "-i", path.join(pastaPng, "p-%05d.png"), "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "30", "-auto-alt-ref", "0", "-an", webm], "gerar o WebM transparente");
  fs.rmSync(pastaPng, { recursive: true, force: true });
}

// folha de conferência sobre amarelo (e a foto ao lado, quando há alinhamento)
const pecas = Object.values(amostras);
if (fotoAlvo) pecas.unshift(await sharp(fotoAlvo).resize(dims.w, dims.h, { fit: "fill" }).png().toBuffer());
const mw = Math.min(520, dims.w), mh = Math.round(mw * dims.h / dims.w);
const composicao = [];
for (let i = 0; i < pecas.length; i++) composicao.push({ input: await sharp(pecas[i]).resize(mw, mh).png().toBuffer(), left: i * (mw + 10) + 10, top: 10 });
await sharp({ create: { width: pecas.length * (mw + 10) + 10, height: mh + 20, channels: 3, background: "#FFE600" } }).composite(composicao).jpeg({ quality: 90 }).toFile(path.join(saida, "conferir.jpg"));

const manifesto = { total: quadros.length, padrao: "q-%03d.webp", largura: dims.w, altura: dims.h, fps: fpsFinal, kb: Math.round(bytes / 1024),
  fundoTirado: !!opcoes["tirar-fundo"], corDoFundo: corUsada ? hex(corUsada) : null, alinhadoA: fotoAlvo ? path.basename(fotoAlvo) : null, webm: webm ? "video.webm" : null };
fs.writeFileSync(path.join(saida, "manifesto.json"), JSON.stringify(manifesto, null, 1));
fs.rmSync(temp, { recursive: true, force: true });

console.log(`\n${quadros.length} quadros ${dims.w}x${dims.h} em ${saida} (${manifesto.kb} KB no total, ${Math.round(bytes / 1024 / quadros.length)} KB por quadro).`);
if (webm) console.log(`WebM transparente: ${webm} (${Math.round(fs.statSync(webm).size / 1024)} KB). O Safari não toca transparência em WebM: lá o site usa os quadros.`);
if (manifesto.kb > 3500) console.log(`ATENÇÃO: ${manifesto.kb} KB é pesado pra um efeito só. Diminua com --max (60 a 90 quadros bastam), --largura ou --qualidade 70.`);
if (corUsada) console.log(`Fundo tirado: ${hex(corUsada)} (tolerância ${tolerancia}).`);
console.log(`ABRA ${path.join(saida, "conferir.jpg")}: ${fotoAlvo ? "a foto do site, depois " : ""}primeiro, meio e último quadro sobre amarelo. Sobrou fundo ou contorno? Mexa em --tolerancia.${fotoAlvo ? " O 1º quadro tem que ser igual à foto." : ""}`);
console.log(`No HTML: <canvas data-flipbook data-quadros="${path.basename(saida)}/q-%03d.webp" data-total="${quadros.length}" width="${dims.w}" height="${dims.h}"></canvas> (veja references/efeitos.md)`);
