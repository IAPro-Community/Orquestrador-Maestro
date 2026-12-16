#!/usr/bin/env node
/* Estúdio de Sites — captura um site que já existe (pra MELHORAR ou RECRIAR).
 *
 * Uso:
 *   node capturar.mjs --url https://site.com.br --saida captura
 *   node capturar.mjs --url http://localhost:3000 --saida captura --paginas 5
 *
 * Gera em <saida>/:
 *   desktop/passo-01.png ...   a página rolando no computador (1440 x 900)
 *   celular/passo-01.png ...   a página rolando no celular (390 x 844)
 *   INVENTARIO.md              o que o site tem: títulos, textos, botões, menu, imagens, cores, fontes
 *   inventario.json            o mesmo, pra máquina
 *   (com --paginas N)          repete o inventário de texto nas N primeiras páginas internas do menu
 *
 * Só LÊ o site: não baixa imagens, não copia código. O inventário serve para
 * entender e reaproveitar o conteúdo de um site que é da pessoa (ou do cliente
 * dela). Site de terceiros é só referência de ideias: veja references/modos.md.
 */
import fs from "node:fs";
import path from "node:path";
import { lerArgs, carregarPacote, acharChrome } from "./lib/comum.mjs";

const { opcoes } = lerArgs(process.argv.slice(2), ["url", "saida", "paginas"]);
const url = opcoes.url;
const saida = path.resolve(opcoes.saida ?? "captura");
const maxPaginas = Math.max(0, Math.min(12, parseInt(opcoes.paginas ?? "0", 10) || 0));
if (!url) { console.error("Uso: node capturar.mjs --url <endereço> [--saida captura] [--paginas N]"); process.exit(1); }

const chrome = acharChrome();
if (!chrome) { console.error("Chrome não encontrado. Instale o Google Chrome, rode `npx playwright install chromium` ou aponte CHROME_PATH."); process.exit(1); }
const playwright = carregarPacote("playwright-core");
if (!playwright) { console.error("Instale o playwright-core na pasta do site: npm i playwright-core"); process.exit(1); }

// roda dentro da página
function inventariar() {
  const limpo = (t) => (t || "").replace(/\s+/g, " ").trim();
  const visivel = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none"; };
  const conta = (mapa, k, peso = 1) => { if (k) mapa[k] = (mapa[k] || 0) + peso; };
  const cores = { fundo: {}, texto: {}, destaque: {} }, fontes = {};
  const paraHex = (c) => { const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/); if (!m || (m[4] !== undefined && +m[4] < 0.5)) return null; return "#" + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, "0")).join("").toUpperCase(); };
  document.querySelectorAll("body *").forEach((el) => {
    if (!visivel(el)) return;
    const s = getComputedStyle(el), r = el.getBoundingClientRect(), area = r.width * r.height;
    conta(cores.fundo, paraHex(s.backgroundColor), area);
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
      conta(cores.texto, paraHex(s.color), el.textContent.length);
      conta(fontes, s.fontFamily.split(",")[0].replace(/["']/g, "").trim() + (el.matches("h1,h2,h3") ? " (títulos)" : ""), el.textContent.length);
    }
    if (el.matches("a,button,[role=button]")) conta(cores.destaque, paraHex(s.backgroundColor), 1);
  });
  const topo = (m, n) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
  const mesmoSite = (h) => { try { return new URL(h, location.href).origin === location.origin; } catch { return false; } };
  const secoes = [...document.querySelectorAll("main > *, body > section, body > header, body > footer, body > div > section")].filter(visivel).slice(0, 40).map((s) => ({
    marca: s.tagName.toLowerCase() + (s.id ? "#" + s.id : ""),
    titulo: limpo(s.querySelector("h1,h2,h3")?.textContent).slice(0, 120),
    palavras: limpo(s.innerText).split(" ").filter(Boolean).length,
    imagens: s.querySelectorAll("img,picture,video,svg").length,
    alturaTelas: +(s.getBoundingClientRect().height / innerHeight).toFixed(1),
  }));
  return {
    endereco: location.href,
    titulo: document.title,
    descricao: document.querySelector('meta[name="description"]')?.content || "",
    idioma: document.documentElement.lang || "",
    og: Object.fromEntries([...document.querySelectorAll('meta[property^="og:"]')].map((m) => [m.getAttribute("property"), m.content])),
    titulos: [...document.querySelectorAll("h1,h2,h3")].filter(visivel).map((h) => `${h.tagName.toLowerCase()}: ${limpo(h.textContent)}`).slice(0, 80),
    paragrafos: [...document.querySelectorAll("p,li,blockquote,figcaption")].filter(visivel).map((p) => limpo(p.textContent)).filter((t) => t.length > 30).slice(0, 120),
    chamadas: [...new Set([...document.querySelectorAll("a,button")].filter(visivel).filter((b) => { const s = getComputedStyle(b); return b.tagName === "BUTTON" || (s.backgroundColor !== "rgba(0, 0, 0, 0)" && parseFloat(s.paddingLeft) > 8); }).map((b) => `${limpo(b.textContent).slice(0, 60)}${b.href ? " → " + b.getAttribute("href") : ""}`).filter((t) => t.trim().length > 1))].slice(0, 40),
    menu: [...document.querySelectorAll("nav a, header a")].filter(visivel).map((a) => ({ texto: limpo(a.textContent).slice(0, 50), destino: a.getAttribute("href") || "" })).filter((a) => a.texto).slice(0, 40),
    paginasInternas: [...new Set([...document.querySelectorAll("a[href]")].map((a) => a.href.split("#")[0]).filter((h) => mesmoSite(h) && h !== location.href.split("#")[0] && !/\.(pdf|jpg|png|zip|webp)$/i.test(h)))].slice(0, 60),
    formularios: [...document.querySelectorAll("form")].map((f) => [...f.querySelectorAll("input,select,textarea")].map((i) => i.name || i.type || i.tagName.toLowerCase())),
    imagens: [...document.images].filter(visivel).map((i) => ({ src: i.currentSrc || i.src, alt: i.alt, largura: i.naturalWidth, altura: i.naturalHeight })).filter((i) => i.largura > 60).slice(0, 80),
    secoes,
    cores: { fundos: topo(cores.fundo, 6), textos: topo(cores.texto, 4), botoes: topo(cores.destaque, 4) },
    fontes: topo(fontes, 6),
    tecnologia: [["React", "[data-reactroot], #__next, #root"], ["Next.js", "#__next"], ["WordPress", 'link[href*="wp-content"], meta[name="generator"][content*="WordPress"]'], ["Wix", 'meta[name="generator"][content*="Wix"]'], ["Shopify", 'link[href*="cdn.shopify"]'], ["Webflow", "html[data-wf-site]"], ["Elementor", ".elementor"]].filter(([, s]) => document.querySelector(s)).map(([n]) => n),
    alturaTelas: Number((document.documentElement.scrollHeight / innerHeight).toFixed(1)),
  };
}

async function rolar(navegador, nome, largura, altura) {
  const contexto = await navegador.newContext({ viewport: { width: largura, height: altura }, deviceScaleFactor: 1 });
  const pagina = await contexto.newPage();
  await pagina.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await pagina.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await pagina.waitForTimeout(1500);
  const dir = path.join(saida, nome);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const total = Math.min(40, Math.max(1, Math.ceil((await pagina.evaluate(() => document.documentElement.scrollHeight) - altura) / (altura * 0.8)) + 1));
  for (let i = 0; i < total; i++) {
    await pagina.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), Math.round(i * altura * 0.8));
    await pagina.waitForTimeout(700);
    await pagina.screenshot({ path: path.join(dir, `passo-${String(i + 1).padStart(2, "0")}.png`) });
  }
  const inv = nome === "desktop" ? await pagina.evaluate(inventariar) : null;
  await contexto.close();
  return { inv, total };
}

console.log(`Capturando ${url} ...`);
fs.mkdirSync(saida, { recursive: true });
const navegador = await playwright.chromium.launch({ executablePath: chrome, headless: true });
let inv, passos = {}, internas = [];
try {
  const d = await rolar(navegador, "desktop", 1440, 900);
  inv = d.inv; passos.desktop = d.total;
  passos.celular = (await rolar(navegador, "celular", 390, 844)).total;
  if (maxPaginas) {
    const contexto = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
    for (const endereco of inv.paginasInternas.slice(0, maxPaginas)) {
      const pagina = await contexto.newPage();
      try {
        await pagina.goto(endereco, { waitUntil: "domcontentloaded", timeout: 45000 });
        await pagina.waitForTimeout(1200);
        const p = await pagina.evaluate(inventariar);
        internas.push({ endereco: p.endereco, titulo: p.titulo, titulos: p.titulos, paragrafos: p.paragrafos.slice(0, 40), chamadas: p.chamadas.slice(0, 12) });
      } catch (e) { internas.push({ endereco, erro: e.message.split("\n")[0] }); }
      await pagina.close();
    }
    await contexto.close();
  }
} finally { await navegador.close(); }

fs.writeFileSync(path.join(saida, "inventario.json"), JSON.stringify({ ...inv, internas }, null, 1));
const lista = (itens, vazio = "- (nada encontrado)") => (itens.length ? itens.map((i) => `- ${i}`).join("\n") : vazio);
const md = [
  `# Inventário de ${inv.endereco}`,
  "",
  `Capturado em ${new Date().toLocaleString("pt-BR")}. Fotos: desktop/ (${passos.desktop} passos) e celular/ (${passos.celular} passos).`,
  "",
  `- **Título da aba:** ${inv.titulo || "(vazio)"}`,
  `- **Descrição (busca):** ${inv.descricao || "(vazia)"}`,
  `- **Idioma declarado:** ${inv.idioma || "(nenhum)"} · **Altura:** ${inv.alturaTelas} telas · **Feito com:** ${inv.tecnologia.join(", ") || "não identificado"}`,
  `- **Imagem de compartilhamento (og:image):** ${inv.og["og:image"] || "(não tem)"}`,
  "",
  "## Seções, na ordem",
  lista(inv.secoes.map((s) => `${s.marca} — "${s.titulo || "sem título"}" · ${s.palavras} palavras · ${s.imagens} imagem(ns) · ${s.alturaTelas} tela(s)`)),
  "",
  "## Títulos", lista(inv.titulos),
  "", "## Botões e chamadas", lista(inv.chamadas),
  "", "## Menu", lista(inv.menu.map((m) => `${m.texto} → ${m.destino}`)),
  "", "## Formulários", lista(inv.formularios.map((f) => f.join(", "))),
  "", "## Textos (os mais longos primeiro valem a leitura)", lista(inv.paragrafos.slice(0, 60)),
  "", "## Cores em uso",
  `- Fundos (por área): ${inv.cores.fundos.join(", ") || "-"}`,
  `- Textos: ${inv.cores.textos.join(", ") || "-"}`,
  `- Botões: ${inv.cores.botoes.join(", ") || "-"}`,
  "", "## Fontes em uso", lista(inv.fontes),
  "", `## Imagens (${inv.imagens.length})`, lista(inv.imagens.slice(0, 40).map((i) => `${i.largura}x${i.altura} · alt: "${i.alt || ""}" · ${i.src.slice(0, 140)}`)),
  "", `## Páginas internas encontradas (${inv.paginasInternas.length})`, lista(inv.paginasInternas.slice(0, 30)),
  ...(internas.length ? ["", "## Conteúdo das páginas internas", ...internas.flatMap((p) => ["", `### ${p.titulo || p.endereco}`, p.endereco, p.erro ? `(não abriu: ${p.erro})` : lista([...p.titulos, ...p.paragrafos.slice(0, 15)])])] : []),
  "",
  "## Lembrete",
  "Este inventário é o estoque de conteúdo REAL. Ao melhorar ou recriar, nada dele some sem a pessoa saber, e nada novo (preço, número, depoimento) é inventado.",
].join("\n");
fs.writeFileSync(path.join(saida, "INVENTARIO.md"), md, "utf8");
console.log(`Pronto: ${path.join(saida, "INVENTARIO.md")}\n${inv.secoes.length} seções, ${inv.titulos.length} títulos, ${inv.imagens.length} imagens, ${inv.paginasInternas.length} páginas internas.`);
console.log("Agora rode o verificar.mjs na mesma URL pra ter a nota de partida (o \"antes\").");
