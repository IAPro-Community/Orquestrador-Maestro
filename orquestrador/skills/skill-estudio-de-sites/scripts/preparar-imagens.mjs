#!/usr/bin/env node
// Estúdio de Sites: deixa as imagens prontas para o site (recorte da sobra, tamanho, WebP) e monta
// uma prancha para conferir tudo de uma vez.
//
//   node preparar-imagens.mjs --de <site>/assets --para <site>/img [--largura 1920] [--qualidade 82]
//                             [--conjunto a,b,c] [--tela 1000x1250] [--corte 100]
//
// Toda imagem vira WebP com no máximo --largura de lado maior. Recortes com transparência perdem a
// margem vazia. Com --conjunto, as imagens citadas (nomes sem extensão) são postas em telas do mesmo
// tamanho, com o objeto na mesma altura e apoiado na mesma base: trocar uma pela outra no site não
// desloca nada. --corte é o alfa mínimo (0 a 255) para um pixel contar como parte do objeto; suba
// se a borda do recorte vier com resíduo quase invisível, desça para bordas macias (fumaça, líquido).
// Pastas que começam com "_" são ignoradas. Confira a prancha em <para>/_prancha.jpg.
import { mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { lerArgs, exigirSharp, lerRGBA, caixaAlfa } from "./lib/comum.mjs";

const { opcoes } = lerArgs(process.argv.slice(2), ["de", "para", "largura", "qualidade", "conjunto", "tela", "corte"]);
if (!opcoes.de || !opcoes.para) {
  console.error("Uso: node preparar-imagens.mjs --de <pasta> --para <pasta> [--conjunto a,b] [--tela LxA]");
  process.exit(1);
}
const entrada = path.resolve(opcoes.de), saida = path.resolve(opcoes.para);
const sharp = exigirSharp([entrada, saida]);
const ladoMaximo = Number(opcoes.largura) || 1920;
const qualidade = Number(opcoes.qualidade) || 82;
const corte = opcoes.corte === undefined ? 100 : Number(opcoes.corte);
const conjunto = String(opcoes.conjunto || "").split(",").map((s) => s.trim()).filter(Boolean);
const [telaL, telaA] = String(opcoes.tela || "1000x1250").split("x").map(Number);
mkdirSync(saida, { recursive: true });

const arquivos = readdirSync(entrada).filter((n) => /\.(png|jpe?g|webp)$/i.test(n) && !n.startsWith("_")).sort();
if (!arquivos.length) { console.error(`Nenhuma imagem em ${entrada}`); process.exit(1); }
const feitos = [];

async function recortar(arquivo) {
  const pixels = await lerRGBA(sharp, arquivo);
  const caixa = caixaAlfa(pixels, corte);
  const inteira = !caixa || (caixa.width === pixels.w && caixa.height === pixels.h);
  return { caixa: inteira ? null : caixa, transparente: !inteira };
}

for (const nome of arquivos) {
  const id = path.basename(nome, path.extname(nome));
  const origem = path.join(entrada, nome);
  const alvo = path.join(saida, `${id}.webp`);
  const { caixa, transparente } = await recortar(origem);
  let imagem = sharp(origem);
  if (caixa) imagem = imagem.extract(caixa);
  let info;
  if (conjunto.includes(id) && transparente) {
    // mesma tela para todos: objeto com 86% da altura, centralizado e apoiado a 4% da base
    const alturaObjeto = Math.round(telaA * 0.86);
    const peca = await imagem.resize({ height: alturaObjeto, width: Math.round(telaL * 0.94), fit: "inside" }).png().toBuffer({ resolveWithObject: true });
    info = await sharp({ create: { width: telaL, height: telaA, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: peca.data, left: Math.round((telaL - peca.info.width) / 2), top: telaA - Math.round(telaA * 0.04) - peca.info.height }])
      .webp({ quality: qualidade, alphaQuality: 90 }).toFile(alvo);
  } else {
    info = await imagem.resize({ width: ladoMaximo, height: ladoMaximo, fit: "inside", withoutEnlargement: true })
      .webp({ quality: qualidade, alphaQuality: 90 }).toFile(alvo);
  }
  feitos.push({ id, alvo, largura: info.width, altura: info.height, kb: Math.round(info.size / 1024) });
  console.log(`${id}.webp  ${info.width}x${info.height}  ${Math.round(info.size / 1024)} KB${conjunto.includes(id) ? "  (conjunto)" : ""}`);
}

// prancha: miniaturas sobre um fundo contrastante, para achar sobra de recorte e desalinhamento
const lado = 260, colunas = Math.min(5, feitos.length), linhas = Math.ceil(feitos.length / colunas);
const pecas = [];
for (const [i, f] of feitos.entries()) {
  const x = (i % colunas) * (lado + 10) + 10, y = Math.floor(i / colunas) * (lado + 34) + 10;
  pecas.push({ input: await sharp(f.alvo).resize(lado, lado, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(), left: x, top: y });
  const rotulo = `${f.id} · ${f.kb} KB`.replace(/[<&>]/g, "");
  pecas.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="24"><text x="2" y="17" font-family="sans-serif" font-size="14" fill="#111">${rotulo}</text></svg>`), left: x, top: y + lado + 4 });
}
await sharp({ create: { width: colunas * (lado + 10) + 10, height: linhas * (lado + 34) + 10, channels: 3, background: "#E8D44D" } })
  .composite(pecas).jpeg({ quality: 84 }).toFile(path.join(saida, "_prancha.jpg"));
console.log(`\n${feitos.length} imagem(ns) em ${saida}. Confira _prancha.jpg antes de montar.`);
