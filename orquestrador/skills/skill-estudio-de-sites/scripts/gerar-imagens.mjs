#!/usr/bin/env node
// Estúdio de Sites: gera as imagens de um plano, em um ou mais provedores, com teto de gasto.
//
//   node gerar-imagens.mjs plano.json                      ensaio: lista, soma e confere chave e teto (não gasta)
//   node gerar-imagens.mjs plano.json --gerar              gera o que ainda não existe
//   node gerar-imagens.mjs plano.json --gerar --so a,b     gera ou refaz só as imagens "a" e "b"
//   node gerar-imagens.mjs plano.json --provedor openai    troca o provedor nesta rodada
//
// Sem --gerar nenhuma API é chamada. O plano (veja modelo/plano-exemplo.json):
//   pasta      onde gravar, relativa ao plano                    preco   número, ou tabela por resolução
//   provedor   um dos nomes de modelos.json                      teto    gasto máximo do projeto
//   moeda      rótulo usado nas mensagens                        paralelo  chamadas ao mesmo tempo (1 a 6)
//   imagens[]  id, pedido, formato ("1:1", "3:4", "16:9"), resolucao ("1K", "2K", "4K"),
//              fundo ("transparente", "opaco", "auto"), base (arquivos de referência),
//              esforco ("baixo", "medio", "alto"), pesquisa (true, só google), provedor
//
// Cada imagem gravada entra em custos.json, ao lado do plano. Refazer move a versão anterior
// para <pasta>/_anteriores. As chaves vêm do ambiente ou de um .env do projeto; o script informa
// onde encontrou a chave e nunca mostra o valor.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { lerArgs, PASTA_SKILL } from "./lib/comum.mjs";

const { opcoes, soltos } = lerArgs(process.argv.slice(2), ["provedor", "so"]);
if (soltos.length !== 1) {
  console.error("Uso: node gerar-imagens.mjs <plano.json> [--gerar] [--so id,id] [--provedor nome]");
  process.exit(1);
}
const morrer = (texto) => { console.error(texto); process.exit(1); };
const lerJson = (arquivo) => JSON.parse(readFileSync(arquivo, "utf8"));

const arquivoPlano = path.resolve(soltos[0]);
const raiz = path.dirname(arquivoPlano);
const plano = lerJson(arquivoPlano);
const lista = Array.isArray(plano.imagens) ? plano.imagens : [];
if (lista.length === 0) morrer(`"imagens" está vazio ou ausente em ${arquivoPlano}`);
const destino = path.resolve(raiz, plano.pasta || ".");
const arquivoCustos = path.join(raiz, "custos.json");
const moeda = plano.moeda || "US$";
const arquivoModelos = process.env.ESTUDIO_MODELOS ? path.resolve(process.env.ESTUDIO_MODELOS) : path.join(PASTA_SKILL, "modelos.json");
const catalogo = lerJson(arquivoModelos);
const dinheiro = (v) => `${moeda} ${v.toFixed(2)}`;

// ---- o que cada imagem pede ----
const FUNDOS = { transparente: "transparent", opaco: "opaque", auto: "auto" };
function ficha(item) {
  const provedor = opcoes.provedor || item.provedor || plano.provedor || catalogo.padrao;
  const fundo = item.fundo || "transparente";
  const resolucao = item.resolucao || "2K";
  let custo = null;
  if (typeof plano.preco === "number") custo = plano.preco;
  else if (plano.preco && typeof plano.preco[resolucao] === "number") custo = plano.preco[resolucao];
  return { id: item.id, pedido: item.pedido, formato: item.formato || "1:1", resolucao, fundo, base: item.base || [],
    esforco: item.esforco || "medio", pesquisa: Boolean(item.pesquisa), provedor, custo };
}
function gravada(id) {
  return ["png", "jpg", "webp"].map((e) => path.join(destino, `${id}.${e}`)).find((a) => existsSync(a)) || null;
}
function localizar(nome) {
  return [destino, raiz].map((d) => path.resolve(d, nome)).find((a) => existsSync(a)) || null;
}

// ---- chaves ----
function pastasDoProjeto() {
  const marcas = [".git", ".claude", ".agents", ".codex", ".gemini", "package.json"];
  const pastas = [];
  for (const partida of new Set([raiz, process.cwd()])) {
    for (let atual = partida; atual !== homedir(); atual = path.dirname(atual)) {
      if (!pastas.includes(atual)) pastas.push(atual);
      if (marcas.some((m) => existsSync(path.join(atual, m))) || path.dirname(atual) === atual) break;
    }
  }
  return pastas;
}
function buscarChave(nomes) {
  for (const nome of nomes) {
    const valor = (process.env[nome] || "").trim();
    if (valor) return { valor, onde: `ambiente (${nome})` };
  }
  for (const pasta of pastasDoProjeto()) {
    const arquivo = path.join(pasta, ".env");
    if (!existsSync(arquivo)) continue;
    for (const linha of readFileSync(arquivo, "utf8").split(/\r?\n/)) {
      const corte = linha.indexOf("=");
      if (corte < 1) continue;
      const nome = linha.slice(0, corte).replace(/^\s*export\s+/, "").trim();
      const valor = linha.slice(corte + 1).split(" #")[0].trim().replace(/^["']|["']$/g, "");
      if (nomes.includes(nome) && valor) return { valor, onde: arquivo };
    }
  }
  return null;
}

// ---- caderno de gastos ----
function caderno() {
  if (!existsSync(arquivoCustos)) return { moeda, lancamentos: [] };
  const lido = lerJson(arquivoCustos);
  return { moeda: lido.moeda || moeda, lancamentos: lido.lancamentos || [] };
}
const somar = (lancamentos) => lancamentos.reduce((total, l) => total + (Number(l.custo) || 0), 0);
function anotar(lancamento) {
  const c = caderno();
  c.lancamentos.push(lancamento);
  c.total = Number(somar(c.lancamentos).toFixed(4));
  writeFileSync(arquivoCustos, JSON.stringify(c, null, 2));
}

// ---- a fila e o que impede de rodar ----
const pedidosSo = opcoes.so ? String(opcoes.so).split(",").map((s) => s.trim()).filter(Boolean) : null;
const todas = lista.map(ficha);
const desconhecidas = (pedidosSo || []).filter((id) => !todas.some((f) => f.id === id));
const fila = pedidosSo ? todas.filter((f) => pedidosSo.includes(f.id)) : todas.filter((f) => !gravada(f.id));
const naFila = new Set(fila.map((f) => f.id));

const impedimentos = desconhecidas.map((id) => `"${id}" não está no plano`);
for (const f of fila) {
  const provedor = catalogo.provedores[f.provedor];
  if (!provedor) { impedimentos.push(`${f.id}: provedor "${f.provedor}" não existe em modelos.json`); continue; }
  if (!f.id || !f.pedido) impedimentos.push(`${f.id || "(sem id)"}: faltam "id" ou "pedido"`);
  if (!(f.fundo in FUNDOS)) impedimentos.push(`${f.id}: fundo "${f.fundo}" inválido`);
  if (f.fundo === "transparente" && provedor.fundoTransparente === false) impedimentos.push(`${f.id}: ${provedor.nome} não faz fundo transparente`);
  for (const nome of f.base) {
    if (localizar(nome)) continue;
    const dona = path.basename(nome, path.extname(nome));
    impedimentos.push(naFila.has(dona)
      ? `${f.id}: usa "${dona}" como base, e ela ainda vai ser gerada nesta rodada. Gere e aprove "${dona}" antes (--so ${dona})`
      : `${f.id}: arquivo de base não encontrado (${nome})`);
  }
}
const provedoresUsados = [...new Set(fila.map((f) => f.provedor))].filter((n) => catalogo.provedores[n]);
const semPreco = fila.some((f) => f.custo === null);
const previsto = semPreco ? null : fila.reduce((t, f) => t + f.custo, 0);
const gasto = somar(caderno().lancamentos);
const temTeto = typeof plano.teto === "number";
if (temTeto && fila.length && semPreco) impedimentos.push(`há teto (${dinheiro(plano.teto)}) mas falta "preco" no plano: sem preço não dá para respeitar o teto`);
if (temTeto && previsto !== null && gasto + previsto > plano.teto + 1e-9) {
  impedimentos.push(`a rodada leva o gasto a ${dinheiro(gasto + previsto)}, acima do teto de ${dinheiro(plano.teto)}. Reduza a rodada ou combine um teto novo`);
}

console.log(opcoes.gerar ? "GERAÇÃO" : "ENSAIO: nenhuma chamada, nenhum gasto");
console.log(`Plano: ${arquivoPlano}`);
console.log(`Destino: ${destino}`);
console.log(`Na rodada: ${fila.length} de ${todas.length} imagem(ns)`);
for (const f of fila) {
  const notas = [f.provedor, f.formato, f.resolucao, `fundo ${f.fundo}`];
  if (f.base.length) notas.push(`${f.base.length} base(s)`);
  if (f.pesquisa) notas.push("pesquisa");
  if (gravada(f.id)) notas.push("substitui a atual");
  console.log(`  ${f.id}: ${notas.join(" · ")}`);
}
for (const nome of provedoresUsados) {
  const p = catalogo.provedores[nome];
  console.log(`${nome}: ${p.nome}, modelo ${p.modelo}, ${p.conferidoEm ? `conferido em ${p.conferidoEm}` : "sem conferência registrada (" + (p.situacao || "confira a documentação") + ")"}`);
  const chave = buscarChave(p.chaves);
  console.log(chave ? `  chave: ${chave.onde}` : `  chave: não encontrada. Ponha ${p.chaves[0]}=... no .env do projeto (${p.ondePegarChave})`);
  if (!chave && opcoes.gerar) impedimentos.push(`falta a chave de ${nome}`);
}
console.log(previsto === null
  ? "Custo previsto: não calculado. Preencha \"preco\" com o valor atual da página de preços do provedor."
  : `Custo previsto: ${dinheiro(previsto)}, pelo preço escrito no plano`);
console.log(`Gasto registrado: ${dinheiro(gasto)}${temTeto ? `, teto ${dinheiro(plano.teto)}` : ", sem teto"}`);
for (const i of impedimentos) console.log(`IMPEDIMENTO: ${i}`);

if (!opcoes.gerar) {
  console.log("\nCombine o custo com quem paga e repita com --gerar.");
  process.exit(impedimentos.length ? 1 : 0);
}
if (impedimentos.length) morrer("\nNada foi gerado.");
if (fila.length === 0) { console.log("\nTodas as imagens do plano já existem."); process.exit(0); }
mkdirSync(destino, { recursive: true });

// ---- provedores: cada um monta a chamada e extrai a imagem da resposta ----
const tipoDe = (arquivo) => ({ ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" })[path.extname(arquivo).toLowerCase()] || "image/png";
const emBase64 = (arquivo) => readFileSync(arquivo).toString("base64");

const PROVEDORES = {
  "google-interactions": {
    montar(p, chave, f) {
      const partes = f.base.map((nome) => {
        const arquivo = localizar(nome);
        return { type: "image", mime_type: tipoDe(arquivo), data: emBase64(arquivo) };
      });
      partes.push({ type: "text", text: f.pedido });
      const corpo = {
        model: p.modelo,
        input: partes,
        response_format: { type: "image", background: FUNDOS[f.fundo], mime_type: f.fundo === "opaco" ? "image/jpeg" : "image/png", aspect_ratio: f.formato, image_size: f.resolucao },
        generation_config: { thinking_level: { baixo: "minimal", medio: "medium", alto: "high" }[f.esforco] || "medium" },
      };
      if (f.pesquisa) corpo.tools = [{ type: "google_search", search_types: ["web_search", "image_search"] }];
      const headers = { "content-type": "application/json", "x-goog-api-key": chave };
      if (p.revisao) headers["api-revision"] = p.revisao;
      return [p.url, { method: "POST", headers, body: JSON.stringify(corpo) }];
    },
    extrair(resposta) {
      // a resposta pode trazer rascunhos antes da imagem final: vale o último bloco de imagem
      let ultima = null;
      const pilha = [resposta];
      while (pilha.length) {
        const no = pilha.shift();
        if (no === null || typeof no !== "object") continue;
        if (no.type === "image" && typeof no.data === "string" && no.data.length > 500) ultima = no;
        pilha.push(...Object.values(no));
      }
      return ultima && { bytes: Buffer.from(ultima.data, "base64"), ext: String(ultima.mime_type).includes("jpeg") ? "jpg" : "png" };
    },
  },
  "openai-images": {
    montar(p, chave, f) {
      const base = p.url.replace(/\/+$/, "");
      const campos = {
        model: p.modelo,
        prompt: f.pedido,
        size: (p.tamanhos || {})[f.formato] || "auto",
        background: FUNDOS[f.fundo],
        output_format: f.fundo === "opaco" ? "jpeg" : "png",
        quality: (p.qualidade || {})[f.esforco] || "auto",
      };
      const headers = { authorization: `Bearer ${chave}` };
      if (f.base.length === 0) {
        return [`${base}/images/generations`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(campos) }];
      }
      const corpo = new FormData();
      Object.entries(campos).forEach(([nome, valor]) => corpo.append(nome, valor));
      for (const nome of f.base) {
        const arquivo = localizar(nome);
        corpo.append("image[]", new Blob([readFileSync(arquivo)], { type: tipoDe(arquivo) }), path.basename(arquivo));
      }
      return [`${base}/images/edits`, { method: "POST", headers, body: corpo }];
    },
    extrair(resposta, f) {
      const dado = resposta.data && resposta.data[0] && resposta.data[0].b64_json;
      return dado ? { bytes: Buffer.from(dado, "base64"), ext: f.fundo === "opaco" ? "jpg" : "png" } : null;
    },
  },
};

const chaves = Object.fromEntries(provedoresUsados.map((n) => [n, buscarChave(catalogo.provedores[n].chaves).valor]));
const PASSAGEIROS = [408, 429, 500, 502, 503, 504];
const SEM_CONSERTO = [400, 401, 403, 404];

async function produzir(f) {
  const p = catalogo.provedores[f.provedor];
  const adaptador = PROVEDORES[p.formato];
  if (!adaptador) return { erro: `modelos.json pede o formato "${p.formato}", que este script não conhece` };
  let status = 0, texto = "";
  for (let vez = 1; vez <= 3; vez++) {
    const resposta = await fetch(...adaptador.montar(p, chaves[f.provedor], f));
    status = resposta.status;
    texto = await resposta.text();
    if (resposta.ok || !PASSAGEIROS.includes(status) || vez === 3) break;
    await new Promise((seguir) => setTimeout(seguir, vez * 4000));
  }
  let json = null;
  try { json = JSON.parse(texto); } catch { /* resposta que não é JSON cai no erro abaixo */ }
  if (status < 200 || status > 299 || !json) {
    return { erro: `HTTP ${status}: ${(json && json.error && json.error.message) || texto.slice(0, 300)}`, fatal: SEM_CONSERTO.includes(status), provedor: p };
  }
  const imagem = adaptador.extrair(json, f);
  if (!imagem) {
    const despejo = path.join(destino, `_resposta-${f.id}.json`);
    writeFileSync(despejo, JSON.stringify(json, null, 2).slice(0, 20000));
    return { erro: `a resposta veio sem imagem (guardada em ${path.basename(despejo)})` };
  }
  const anterior = gravada(f.id);
  if (anterior) {
    const cofre = path.join(destino, "_anteriores");
    mkdirSync(cofre, { recursive: true });
    let versao = 1;
    const vaga = () => path.join(cofre, `${f.id}-v${versao}${path.extname(anterior)}`);
    while (existsSync(vaga())) versao++;
    renameSync(anterior, vaga());
  }
  writeFileSync(path.join(destino, `${f.id}.${imagem.ext}`), imagem.bytes);
  anotar({ quando: new Date().toISOString(), id: f.id, provedor: f.provedor, modelo: p.modelo, resolucao: f.resolucao, custo: f.custo, refeita: Boolean(anterior) });
  return { kb: Math.round(imagem.bytes.length / 1024) };
}

console.log("");
const pendentes = [...fila];
let prontas = 0, falhas = 0, abortar = null;
async function trabalhador() {
  while (pendentes.length && !abortar) {
    const f = pendentes.shift();
    const inicio = Date.now();
    let r;
    try { r = await produzir(f); } catch (e) { r = { erro: e.message }; }
    const tempo = `${Math.round((Date.now() - inicio) / 1000)}s`;
    if (r.erro) { falhas++; console.log(`falhou   ${f.id} (${tempo}): ${r.erro}`); if (r.fatal) abortar = r.provedor; }
    else { prontas++; console.log(`gravada  ${f.id} (${tempo}, ${r.kb} KB)`); }
  }
}
const paralelo = Math.min(6, Math.max(1, Number(plano.paralelo) || 3));
await Promise.all(Array.from({ length: paralelo }, trabalhador));

if (abortar) {
  console.log(`\nRodada interrompida: esse erro indica chave recusada ou API diferente do que modelos.json descreve.`);
  console.log(`Leia ${abortar.documentacao}, corrija ${arquivoModelos} (modelo atual: ${abortar.modelo}) e teste com uma imagem só.`);
}
console.log(`\n${prontas} gravada(s), ${falhas} com falha. Gasto registrado: ${dinheiro(somar(caderno().lancamentos))}.`);
console.log("Abra cada imagem antes de usar: marca fiel, nada inventado, nada cortado.");
process.exit(falhas ? 2 : 0);
