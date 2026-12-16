#!/usr/bin/env node
/* Estúdio de Sites — tira a paleta de fotos reais (embalagem, logo, fachada, prints do site atual).
 * A cor do site sai da marca de verdade, não de um palpite.
 *
 * Uso:
 *   node paleta.mjs referencias/embalagem.jpg referencias/logo.png
 *   node paleta.mjs captura/desktop/passo-01.png --css
 *
 * Mostra, por imagem: as cores dominantes (com a fatia de cada uma), uma sugestão de cor principal,
 * a versão clara dela (o brilho), e se texto branco ou escuro fica legível em cima. Com --css,
 * imprime as variáveis prontas pra colar no :root. Precisa do pacote sharp.
 */
import path from "node:path";
import { lerArgs, exigirSharp, hex, contraste } from "./lib/comum.mjs";

const { opcoes, soltos } = lerArgs();
if (!soltos.length) { console.error("Uso: node paleta.mjs <imagem> [mais imagens] [--css]"); process.exit(1); }
const sharp = exigirSharp(soltos.map((s) => path.dirname(path.resolve(s))));

function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function deHsl(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

async function paleta(arquivo) {
  const { data, info } = await sharp(arquivo).resize(96, 96, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // junta os pixels em caixas de cor (16 tons por canal) e depois funde caixas vizinhas
  const caixas = new Map();
  let validos = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    validos++;
    const k = (data[i] >> 4) << 8 | (data[i + 1] >> 4) << 4 | (data[i + 2] >> 4);
    const c = caixas.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
    c.n++; c.r += data[i]; c.g += data[i + 1]; c.b += data[i + 2];
    caixas.set(k, c);
  }
  let cores = [...caixas.values()].map((c) => ({ rgb: [c.r / c.n, c.g / c.n, c.b / c.n], n: c.n })).sort((a, b) => b.n - a.n);
  const fundidas = [];
  for (const c of cores) {
    const perto = fundidas.find((f) => Math.hypot(f.rgb[0] - c.rgb[0], f.rgb[1] - c.rgb[1], f.rgb[2] - c.rgb[2]) < 42);
    if (perto) { const t = perto.n + c.n; perto.rgb = perto.rgb.map((v, i) => (v * perto.n + c.rgb[i] * c.n) / t); perto.n = t; }
    else fundidas.push({ ...c });
  }
  return { cores: fundidas.sort((a, b) => b.n - a.n).slice(0, 7).map((c) => ({ ...c, fatia: c.n / validos, hsl: hsl(c.rgb) })), w: info.width };
}

const BRANCO = [255, 255, 255], TINTA = [18, 22, 33];
for (const arquivo of soltos) {
  const { cores } = await paleta(path.resolve(arquivo));
  console.log(`\n${arquivo}`);
  cores.forEach((c) => console.log(`  ${hex(c.rgb)}  ${String(Math.round(c.fatia * 100)).padStart(3)}%  ${c.hsl[1] < 0.12 || c.hsl[2] > 0.92 || c.hsl[2] < 0.08 ? "neutra" : "cor"}${c.hsl[2] > 0.9 ? " (quase branco)" : c.hsl[2] < 0.1 ? " (quase preto)" : ""}`));
  // principal: a cor de verdade (não neutra, nem estourada) que mais pesa, com bônus pra saturação
  const candidatas = cores.filter((c) => c.hsl[1] >= 0.18 && c.hsl[2] > 0.1 && c.hsl[2] < 0.88);
  if (!candidatas.length) { console.log("  Sem cor marcante: a imagem é quase toda neutra. Escolha a cor principal com a pessoa."); continue; }
  const principal = candidatas.sort((a, b) => b.fatia * (0.4 + b.hsl[1]) - a.fatia * (0.4 + a.hsl[1]))[0];
  const [h, s, l] = principal.hsl;
  const luz = deHsl(h, Math.min(1, s * 1.05), Math.min(0.72, l + 0.2));
  const funda = deHsl(h, Math.min(1, s * 0.9), Math.max(0.07, l * 0.42));
  // acento: a outra cor da imagem mais distante no círculo de cores
  const longe = (c) => { const d = Math.abs(c.hsl[0] - h) % 360; return d > 180 ? 360 - d : d; };
  const acento = candidatas.filter((c) => c !== principal && longe(c) > 40).sort((a, b) => longe(b) * b.hsl[1] - longe(a) * a.hsl[1])[0];
  const cb = contraste(principal.rgb, BRANCO), ct = contraste(principal.rgb, TINTA);
  console.log(`  Principal sugerida: ${hex(principal.rgb)} · clara (brilho): ${hex(luz)} · funda (seções escuras): ${hex(funda)}${acento ? ` · acento vindo da própria imagem: ${hex(acento.rgb)}` : ""}`);
  console.log(`  Texto em cima da principal: branco ${cb.toFixed(1)}:1, escuro ${ct.toFixed(1)}:1 → use ${cb >= ct ? "branco" : "escuro"}${Math.max(cb, ct) < 4.5 ? " (ATENÇÃO: nenhum dos dois chega a 4,5:1; escureça ou clareie a cor pra texto pequeno)" : ""}`);
  if (opcoes.css) {
    console.log(`\n  :root {\n    --mundo: ${hex(principal.rgb)};\n    --mundo-luz: ${hex(luz)};\n    --escuro: ${hex(funda)};${acento ? `\n    --acento: ${hex(acento.rgb)};` : ""}\n  }`);
  }
}
console.log("\nA paleta é ponto de partida: confira a olho contra a foto e fique com UMA cor principal e UM acento.");
