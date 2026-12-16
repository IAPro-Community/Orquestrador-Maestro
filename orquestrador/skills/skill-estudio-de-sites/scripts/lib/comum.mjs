// Estúdio de Sites: funções compartilhadas pelos scripts (argumentos, pacotes, navegador, pixels, cor).
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const fs = { existsSync, readdirSync };
const os = { homedir };

export const PASTA_SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// ---- linha de comando ----
export function lerArgs(argv = process.argv.slice(2), comValor = []) {
  const opcoes = {}, soltos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { soltos.push(a); continue; }
    const nome = a.slice(2);
    if (comValor.includes(nome)) {
      if (argv[i + 1] === undefined) { console.error(`Falta o valor de --${nome}`); process.exit(1); }
      opcoes[nome] = argv[++i];
    } else opcoes[nome] = true;
  }
  return { opcoes, soltos };
}

/* ---------- pacotes instalados na pasta do site ---------- */
export function carregarPacote(nome, pastas = []) {
  for (const base of [process.cwd(), ...pastas, PASTA_SKILL].filter(Boolean)) {
    let dir = path.resolve(base);
    for (let n = 0; n < 4; n++) {
      try { return createRequire(path.join(dir, "_.js"))(nome); } catch {}
      const pai = path.dirname(dir);
      if (pai === dir) break;
      dir = pai;
    }
  }
  return null;
}
export function exigirSharp(pastas = []) {
  const sharp = carregarPacote("sharp", pastas);
  if (!sharp) { console.error("Falta o pacote sharp. Na pasta do site, rode:  npm i sharp"); process.exit(1); }
  return sharp;
}

/* ---------- Chrome / Chromium ---------- */
export function acharChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const local = process.env.LOCALAPPDATA;
  const fixos = [
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome",
    "/usr/bin/chromium-browser", "/usr/bin/chromium", "/snap/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ...["C:/Program Files", "C:/Program Files (x86)", local].filter(Boolean).map((raiz) => `${raiz}/Google/Chrome/Application/chrome.exe`),
  ];
  const achado = fixos.find((c) => c && fs.existsSync(c));
  if (achado) return achado;
  // Chromium baixado pelo Playwright (npx playwright install chromium)
  const caches = [
    path.join(os.homedir(), ".cache", "ms-playwright"),
    path.join(os.homedir(), "Library", "Caches", "ms-playwright"),
    path.join(process.env.LOCALAPPDATA || "", "ms-playwright"),
  ];
  for (const cache of caches) {
    if (!cache || !fs.existsSync(cache)) continue;
    const versoes = fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const v of versoes) {
      for (const rel of ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-win/chrome.exe", "chrome-win64/chrome.exe",
        "chrome-mac/Chromium.app/Contents/MacOS/Chromium", "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium"]) {
        const exe = path.join(cache, v, rel);
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  return null;
}

// ---- pixels ----
export async function lerRGBA(sharp, entrada) {
  const { data, info } = await sharp(entrada).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}
// menor retângulo que contém todo pixel com alfa acima do corte (null se não há nenhum)
export function caixaAlfa({ data, w, h }, corte = 128) {
  let esq = Infinity, dir = -1, cima = Infinity, baixo = -1;
  for (let i = 3, p = 0; i < data.length; i += 4, p++) {
    if (data[i] <= corte) continue;
    const col = p % w, lin = (p - col) / w;
    esq = Math.min(esq, col); dir = Math.max(dir, col);
    cima = Math.min(cima, lin); baixo = Math.max(baixo, lin);
  }
  if (dir < 0) return null;
  return { left: esq, top: cima, width: dir - esq + 1, height: baixo - cima + 1 };
}

/* ---------- chave de cor (tirar um fundo liso) ----------
 * O fundo é a cor dos cantos. Só some o fundo LIGADO às bordas do quadro
 * (preenchimento a partir das bordas): uma área do produto com a mesma cor do
 * fundo não vira buraco. A borda fica macia e sem resto da cor do fundo. */
export function corDoFundo({ data, w, h }) {
  const lado = Math.max(4, Math.round(Math.min(w, h) * 0.03));
  const r = [], g = [], b = [];
  for (const [cx, cy] of [[0, 0], [w - lado, 0], [0, h - lado], [w - lado, h - lado]]) {
    for (let y = cy; y < cy + lado; y++) for (let x = cx; x < cx + lado; x++) {
      const i = (y * w + x) * 4;
      r.push(data[i]); g.push(data[i + 1]); b.push(data[i + 2]);
    }
  }
  const mediana = (v) => v.sort((p, q) => p - q)[v.length >> 1];
  return [mediana(r), mediana(g), mediana(b)];
}
// devolve { data (RGBA novo), fundoIrregular: fração dos cantos longe da cor do fundo }
export function chaveDeCor(img, { cor = null, tolerancia = 26, suave = 44 } = {}) {
  const { data, w, h } = img;
  const [br, bg, bb] = cor ?? corDoFundo(img);
  const n = w * h;
  const dist = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const dr = data[i] - br, dg = data[i + 1] - bg, db = data[i + 2] - bb;
    dist[p] = Math.sqrt(dr * dr + dg * dg + db * db);
  }
  const limite = tolerancia + suave;
  // preenchimento a partir das bordas: marca o fundo ligado ao lado de fora
  const fora = new Uint8Array(n);
  const pilha = new Int32Array(n);
  let topo = 0;
  const tentar = (p) => { if (!fora[p] && dist[p] < limite) { fora[p] = 1; pilha[topo++] = p; } };
  for (let x = 0; x < w; x++) { tentar(x); tentar((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { tentar(y * w); tentar(y * w + w - 1); }
  while (topo) {
    const p = pilha[--topo], x = p % w;
    if (x > 0) tentar(p - 1);
    if (x < w - 1) tentar(p + 1);
    if (p >= w) tentar(p - w);
    if (p < n - w) tentar(p + w);
  }
  const saida = Buffer.from(data);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (!fora[p]) continue;
    const a = Math.min(1, Math.max(0, (dist[p] - tolerancia) / suave));
    if (a <= 0) { saida[i + 3] = 0; continue; }
    // tira a cor do fundo misturada na borda
    saida[i] = Math.min(255, Math.max(0, Math.round((data[i] - (1 - a) * br) / a)));
    saida[i + 1] = Math.min(255, Math.max(0, Math.round((data[i + 1] - (1 - a) * bg) / a)));
    saida[i + 2] = Math.min(255, Math.max(0, Math.round((data[i + 2] - (1 - a) * bb) / a)));
    saida[i + 3] = Math.round(a * data[i + 3]);
  }
  return { data: saida, w, h, cor: [br, bg, bb] };
}

export const hex = ([r, g, b]) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
export function deHex(texto) {
  const m = /^#?([0-9a-f]{6})$/i.exec(texto ?? "");
  if (!m) return null;
  return [0, 2, 4].map((i) => Number.parseInt(m[1].slice(i, i + 2), 16));
}
export function luminancia([r, g, b]) {
  const c = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contraste(a, b) {
  const la = luminancia(a), lb = luminancia(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
