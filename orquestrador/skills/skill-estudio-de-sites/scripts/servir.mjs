#!/usr/bin/env node
// Estúdio de Sites: servidor local de arquivos estáticos, para conferir o site no navegador.
//   node servir.mjs --pasta <site> [--porta 4600]
// Atende só 127.0.0.1, não guarda cache e responde a pedidos de trecho (Range), que o vídeo precisa.
import http from "node:http";
import { createReadStream, promises as fsp } from "node:fs";
import path from "node:path";
import { lerArgs } from "./lib/comum.mjs";

const { opcoes } = lerArgs(process.argv.slice(2), ["pasta", "porta"]);
const base = path.resolve(opcoes.pasta || ".");
const porta = Number(opcoes.porta) || 4600;

const TIPOS = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8", txt: "text/plain; charset=utf-8",
  xml: "application/xml", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  webp: "image/webp", avif: "image/avif", gif: "image/gif", ico: "image/x-icon",
  mp4: "video/mp4", webm: "video/webm", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf",
};

async function resolver(urlBruta) {
  const caminho = decodeURIComponent(new URL(urlBruta, "http://local").pathname);
  const alvo = path.join(base, path.normalize(caminho));
  if (alvo !== base && !alvo.startsWith(base + path.sep)) return null;
  for (const candidato of [alvo, path.join(alvo, "index.html"), `${alvo}.html`]) {
    const info = await fsp.stat(candidato).catch(() => null);
    if (info && info.isFile()) return { arquivo: candidato, tamanho: info.size };
  }
  return null;
}

http.createServer(async (pedido, resposta) => {
  let achado = null;
  try { achado = await resolver(pedido.url); } catch { /* endereço malformado vira 404 */ }
  if (!achado) {
    resposta.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    resposta.end("Não encontrado");
    return;
  }
  const cabecalhos = {
    "content-type": TIPOS[path.extname(achado.arquivo).slice(1).toLowerCase()] || "application/octet-stream",
    "cache-control": "no-store",
    "accept-ranges": "bytes",
  };
  const trecho = /^bytes=(\d*)-(\d*)$/.exec(pedido.headers.range || "");
  let inicio = 0, fim = achado.tamanho - 1, codigo = 200;
  if (trecho && (trecho[1] || trecho[2])) {
    if (trecho[1]) { inicio = Number(trecho[1]); if (trecho[2]) fim = Math.min(fim, Number(trecho[2])); }
    else inicio = Math.max(0, achado.tamanho - Number(trecho[2]));
    if (inicio > fim) { resposta.writeHead(416, { "content-range": `bytes */${achado.tamanho}` }); resposta.end(); return; }
    codigo = 206;
    cabecalhos["content-range"] = `bytes ${inicio}-${fim}/${achado.tamanho}`;
  }
  cabecalhos["content-length"] = achado.tamanho ? fim - inicio + 1 : 0;
  resposta.writeHead(codigo, cabecalhos);
  if (pedido.method === "HEAD" || !achado.tamanho) { resposta.end(); return; }
  createReadStream(achado.arquivo, { start: inicio, end: fim }).pipe(resposta);
}).on("error", (erro) => {
  console.error(erro.code === "EADDRINUSE" ? `A porta ${porta} está ocupada. Escolha outra com --porta.` : erro.message);
  process.exit(1);
}).listen(porta, "127.0.0.1", () => console.log(`Servindo ${base} em http://localhost:${porta}`));
