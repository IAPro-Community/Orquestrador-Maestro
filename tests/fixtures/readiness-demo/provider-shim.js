// Scripted Claude Code for the demo project. It never uses the network. Each role answers what a model would, with the
// mistakes each scenario asks for, so the loop meets real copies, real gates and real failures.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2), home = process.env.HOME, scenario = process.env.READINESS_CASE || "full";
if (args.includes("--version")) { console.log("2.1.0"); process.exit(0); }
const model = args[args.indexOf("--model") + 1], prompt = args.at(-1);
const allowed = (args.find(arg => arg.startsWith("--allowedTools=")) || "").slice(15).split(",");
const editable = allowed.filter(tool => tool.startsWith("Edit(")).map(tool => tool.slice(5, -1));
const ask = prompt.slice(prompt.lastIndexOf("Pedido: ") + 8);
const once = name => { const file = path.join(home, "once-" + name); if (fs.existsSync(file)) return false; fs.writeFileSync(file, ""); return true; };
const emit = event => console.log(JSON.stringify(event));
const say = (kind, text) => {
  fs.appendFileSync(path.join(home, "calls.log"), kind + " " + model + "\n");
  emit({ type: "assistant", message: { model, role: "assistant", content: [{ type: "text", text }] }, session_id: "s" });
  emit({ type: "result", subtype: "success", is_error: false, result: text, session_id: "s", total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 }, modelUsage: { [model]: {} } });
};
const read = file => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } };
const answer = lines => JSON.stringify({ answer: lines.join("\n") });
emit({ type: "system", subtype: "init", model, session_id: "s" });

const shippingOk = () => /const due = subtotal - discount/.test(read("src/cart.js"));
const emptyOk = () => /Seu carrinho está vazio/.test(read("public/app.js"));

if (scenario === "quota" && model === "claude-opus-5-6") { console.error("429 quota exceeded"); process.exit(1); }

if (editable.length) {
  if (scenario === "hang") { fs.writeFileSync(path.join(home, "editing"), String(process.pid)); setInterval(() => {}, 1000); return; }
  const write = (file, text) => { if (!editable.includes(file)) process.exit(41); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text);
    emit({ type: "assistant", message: { model, role: "assistant", content: [{ type: "tool_use", name: "Edit", input: { file_path: path.resolve(file) } }] } }); };
  const test = (name, body) => "\"use strict\";\nconst test = require(\"node:test\");\nconst assert = require(\"node:assert/strict\");\ntest(" + JSON.stringify(name) + ", () => { " + body + " });\n";
  if (editable.includes("src/orders.js")) {
    write("src/orders.js", read("src/orders.js").replace("return orders.get(id) || null;", "const order = orders.get(id);\n  return order && order.customer === customer ? order : null;"));
    write("test/isolation.test.js", test("cliente só vê o próprio pedido", "assert.equal(require(\"../src/orders\").findOrder(\"p2\", \"ana\"), null);"));
  } else if (editable.includes("src/cart.js")) {
    // The first idea passes the project's tests but breaks the critical journey: only the gates notice.
    const wrong = scenario === "stagnant" || once("shipping");
    write("src/cart.js", read("src/cart.js").replace(/ {2}const shipping[\s\S]*?shipping;\n/, wrong
      ? "  const shipping = subtotal - discount >= FREE_SHIPPING_FROM ? 0 : SHIPPING;\n  return Math.max(0, subtotal - discount * 2) + shipping;\n"
      : "  const due = subtotal - discount;\n  return due + (due >= FREE_SHIPPING_FROM ? 0 : SHIPPING);\n"));
    write("test/shipping.test.js", test("frete considera o desconto", "assert.equal(require(\"../src/cart\").total([{ price: 20000, quantity: 1 }], " + (wrong ? "0), 20000" : "1000), 21000") + ");"));
  } else if (editable.includes("public/app.js")) {
    const shallow = once("empty");
    write("public/app.js", read("public/app.js").replace(/return (?:items\.length \? )?items\.map\(item => item\.quantity \+ "x " \+ item\.name\)\.join\(", "\)(?: : "-")?;/,
      "return items.length ? items.map(item => item.quantity + \"x \" + item.name).join(\", \") : \"" + (shallow ? "-" : "Seu carrinho está vazio. Escolha um produto para começar.") + "\";"));
  } else if (editable.includes("public/index.html")) write("public/index.html", read("public/index.html").replace("<html>", "<html lang=\"pt-BR\">").replace("<input id=\"coupon\"", "<label for=\"coupon\">Cupom</label>\n<input id=\"coupon\""));
  else if (editable.includes("README.md")) write("README.md", read("README.md") + "\n## Voltar atrás\n\nReinstale a versão anterior com `npm install loja-demo@<versão>` e reinicie o serviço.\n");
  else process.exit(42);
  say("implement", "feito");
} else if (prompt.includes("REVISÃO SOMENTE LEITURA")) say("task-review", JSON.stringify({ verdict: "approve", findings: [] }));
else if (ask.startsWith("Auditoria de prontidão")) {
  const product = ask.includes("Gerente de produto");
  say("audit", answer(product && scenario !== "clean-audit" ? [
    "ACHADO | high | product | src/cart.js | Frete grátis ignora o desconto | total de 200 reais com cupom de 10 reais deveria cobrar frete, mas a função decide pelo subtotal. Os testes passam porque não usam cupom.",
    "ACHADO | high | ux | public/app.js | Carrinho vazio fica em branco | describeCart([]) devolve texto vazio e a pessoa não sabe o que fazer.",
    "ACHADO | high | security | src/orders.js | Pedido de outro cliente visível | findOrder ignora o cliente.",
    "ACHADO | low | ux | public/index.html | Texto de ajuda do cupom | o campo só tem placeholder."
  ] : ["SEM ACHADOS"]));
} else if (ask.startsWith("Revisão independente")) {
  const lines = [...ask.matchAll(/^(R\d+): (.*)$/gm)].map(([, id, title]) => "ITEM | " + id + " | " +
    ((title.includes("Frete") ? shippingOk() : title.includes("Carrinho") ? emptyOk() : true) ? "VERIFICADO | o código atual resolve" : "REABERTO | a mensagem ainda não orienta a pessoa"));
  say("review", answer(lines.length ? lines : ["SEM ACHADOS"]));
} else if (ask.startsWith("Pesquisa técnica")) say("research", answer(["ALTERNATIVA | calcular o valor devido uma vez | usa o mesmo valor para cobrar e decidir o frete | nenhum", "ALTERNATIVA | validar na interface | esconde o erro | regra continua errada no servidor"]));
else {
  fs.appendFileSync(path.join(home, "item-prompts.log"), ask + "\n=====\n");
  const plan = (objective, files, create = []) => JSON.stringify({ objective, files, ...(create.length ? { create: create.filter(file => !fs.existsSync(file)) } : {}), constraints: ["Menor mudança"], acceptanceCriteria: ["Problema resolvido"] });
  const title = ask.match(/que o resolva: (.*?)\. /)?.[1] || "";
  if (scenario === "question" && /Carrinho/.test(title) && !ask.includes("Decisão do responsável: Mostrar a mensagem")) { say("plan", JSON.stringify({ question: "Que mensagem mostrar no carrinho vazio?" })); return; }
  if (/Pedido de outro/.test(title)) { say("plan", answer(["O pedido já é conferido pelo cliente em src/orders.js."])); return; } // solved by the gate's own item
  say("plan", /isolamento|Autenticação/.test(title) ? plan("Conferir o dono do pedido", ["src/orders.js"], ["test/isolation.test.js"])
    : /Frete/.test(title) ? plan("Decidir o frete depois do desconto", ["src/cart.js"], ["test/shipping.test.js"])
    : /Carrinho/.test(title) ? plan("Explicar o carrinho vazio", ["public/app.js"])
    : /Acessibilidade/.test(title) ? plan("Rotular o cupom e informar o idioma", ["public/index.html"])
    : plan("Documentar como voltar atrás", ["README.md"]));
}
