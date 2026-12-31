"use strict";
// Opt-in access to a complete interactive client. No change to the normal OMP
// launch, native CLI settings, or the Maestro orchestration protocol.
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, stripVTControlCharacters } = require("node:util");
const { createInterface } = require("node:readline/promises");
const { createNexusAccounts } = require("../../runtime/accounts/nexus");
const { lockProject, lockFile } = require("../../runtime/interaction/result-lifecycle");
const { inspectProject, describeProject } = require("../../runtime/interaction/project-brief");
const { locate, openCopy, createCopy, inspectCopy, applyCopy, discardCopy, fault } = require("../../runtime/interaction/chat-workspace");
const { listHosts, launchSpec, checkIsolation, sandbox, verifyCopy } = require("../../runtime/interaction/chat-host");
const { findLogin, collectLogin, dropLogin } = require("../../runtime/interaction/chat-login");
const { undoLastApply, lastApplied } = require("../../runtime/interaction/apply-result");

const usage = `maestro-cli chat [codex|claude|opencode] [opções]   Piloto para Linux
  --list [--json]          Inspeciona o projeto e os clientes, sem inferência
  --conversation NOME      Separa a cópia desta conversa dentro do projeto
  --model ID               Solicita um modelo. No OpenCode 2 selecione na tela
  --account PROVEDOR:CONTA Usa o Nexus, inclusive com PROVEDOR:balance
  --allow-tests            Permite editar testes nesta nova cópia
  --project-path PASTA     Raiz de um repositório Git de confiança
  --resume                 Reabre a cópia com o cliente escolhido
  --review                 Revisa uma cópia pendente sem chamar modelos
  --undo                   Desfaz a última aplicação desta conversa

Para planejar, delegar e conferir o modelo executado, use maestro-cli orchestrate.
Sem opções, o cliente usa seu próprio login e seletor de modelos. Saia dele para
revisar o diff. O projeto só recebe o resultado depois de digitar aplicar.`;

const plain = text => stripVTControlCharacters(String(text)).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");
const show = text => console.log(plain(text));

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(question + " ")).trim().toLowerCase(); }
  finally { rl.close(); }
}

function parse(args) {
  const flag = { type: "boolean" }, text = { type: "string" };
  const { values: v, positionals } = parseArgs({ args, allowPositionals: true, options: {
    list: flag, json: flag, review: flag, resume: flag, undo: flag, "allow-tests": flag,
    "project-path": text, conversation: text, model: text, account: text
  } });
  if (positionals.length > 1 || (v.json && !v.list) || [v.review, v.resume, v.list, v.undo].filter(Boolean).length > 1 ||
      (v.conversation !== undefined && !/^[a-zA-Z0-9_-]{1,64}$/.test(v.conversation)) ||
      ((v.review || v.undo || v.list) && (positionals.length || v.account !== undefined || v.model !== undefined || v["allow-tests"])) ||
      (v.resume && v["allow-tests"]) || v.account === "") throw fault("CHAT_OPTIONS", "Opções incompatíveis. Consulte maestro-cli chat --help.");
  return { ...v, host: positionals[0], root: path.resolve(v["project-path"] || ".") };
}

async function selectClient(options) {
  const choices = (await listHosts()).filter(h => h.installed);
  if (!choices.length) throw fault("CHAT_HOST", "Instale Codex, Claude Code ou OpenCode para usar chat.");
  let client = options.host;
  if (!client) {
    show(choices.map((h, i) => (i + 1) + ". " + h.id + " " + (h.version || "")).join("\n"));
    client = choices[Number(await ask("Escolha o cliente. Enter cancela.")) - 1]?.id;
    if (!client) return null;
  }
  const host = choices.find(item => item.id === client);
  if (!host) throw fault("CHAT_HOST", "Cliente indisponível. Consulte maestro-cli chat --list.");
  const account = options.account ? await createNexusAccounts().resolve(options.account, { expectedProvider: client }) : null;
  const spec = launchSpec(host, options.model, account);
  show(client + " · " + (options.model || "modelo do cliente") + " · " + (account ? "Nexus " + account.profile : "login do cliente"));
  show("O cliente usa a própria cota e permissões. A cópia inclui alterações locais e arquivos novos visíveis ao Git.");
  show("Use apenas projetos e clientes de confiança. O cliente pode ler dados locais e acessar a rede.");
  return await ask("Abrir o cliente na cópia? [s/N]") === "s" ? { spec, client, account } : null;
}

// Brings renewed tokens back. Without proof that they belong to the same account, only the user can tell.
async function returnLogin(loc) {
  const result = collectLogin(loc);
  if (result === "refused") show("O login mudou dentro do chat e não foi copiado. Seu login anterior foi mantido; se ele falhar, entre de novo no cliente.");
  if (result !== "unproven") return;
  show("O login foi renovado dentro do chat, mas o cliente não informa de qual conta ele é.");
  if (await ask("Se você não trocou de conta no chat, digite guardar. Enter mantém o login anterior.") === "guardar") {
    show(collectLogin(loc, { accept: true }) === "saved" ? "Login renovado guardado." : "O login não pôde ser guardado. Se ele falhar, entre de novo no cliente.");
  } else {
    dropLogin(loc);
    show("Login anterior mantido. Se ele falhar, entre de novo no cliente.");
  }
}

async function review(loc, record) {
  let proposal;
  try { proposal = inspectCopy(loc, record); }
  catch (error) {
    if (!["CHAT_SCOPE", "CHAT_DIFF"].includes(error.code)) throw error;
    show(error.message);
  }
  if (proposal?.files.length) {
    show(proposal.files.map(file => file.path + "  +" + file.added + " -" + file.removed).join("\n"));
    if (proposal.testsChanged) show("A proposta também altera testes. Confira se continuam cobrindo os casos necessários.");
    show(proposal.patch.toString("utf8"));
    if (record.checks.length) show("O Maestro vai executar na cópia, sem rede, " + record.checks.join(", ") + ".");
    else show("Sem verificação automática. Confira o diff manualmente.");
  } else if (proposal) show("Nenhum arquivo para aplicar.");
  const action = await ask((proposal?.files.length ? (record.checks.length ? "Digite verificar para testar, " : "Digite revisar para continuar, ") : "Digite ") +
    "descartar para excluir a cópia ou Enter para decidir depois.");
  if (action === "descartar") { discardCopy(loc, record); show("Cópia descartada."); return 0; }
  if (proposal?.files.length && action === (record.checks.length ? "verificar" : "revisar")) {
    const result = verifyCopy(loc, record, proposal.files);
    if (!result.ok) {
      show("Falha em " + result.command + ". Aplicação bloqueada.\n" + result.diagnostic);
      return 1;
    }
    if (!inspectCopy(loc, record).patch.equals(proposal.patch)) throw fault("APPLY_STALE", "A proposta mudou durante a verificação.");
    show(result.verified ? "Verificações da cópia passaram." : "Resultado sem verificação automática.");
    if (await ask("Digite aplicar para alterar o projeto ou Enter para conservar a cópia.") === "aplicar") {
      const release = lockProject(loc.project);
      let applied;
      try { applied = applyCopy(loc, record, proposal); } finally { release(); }
      show(applied.undoAvailable
        ? "Alteração aplicada ao projeto sem commit. Use chat --undo na mesma conversa para desfazer."
        : "Alteração aplicada ao projeto sem commit. Reversão automática indisponível; inspecione os arquivos manualmente.");
      discardCopy(loc, record);
      return 0;
    }
  }
  show("Cópia preservada. Use chat --resume para ajustar ou chat --review para decidir na mesma conversa.");
  return 0;
}

async function handleChatCommand(args) {
  if (args.includes("--help") || args.includes("-h")) { show(usage); return 0; }
  let unlock;
  try {
    const opt = parse(args);
    const project = inspectProject(opt.root);
    if (opt.list) {
      const clients = await listHosts();
      if (opt.json) show(JSON.stringify({ project, clients, platform: process.platform }));
      else {
        show(describeProject(project));
        for (const client of clients) show(client.id + " · " + (client.installed ? client.version || "instalado" : "indisponível"));
        show("O piloto requer Linux e bubblewrap com overlay. Login e modelos ainda não confirmados.");
      }
      return 0;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw fault("CHAT_TTY", "Abra um terminal interativo ou use chat --list.");
    const loc = locate(opt.root, opt.conversation);
    if (opt.undo) {
      const release = lockProject(loc.project);
      try {
        const last = lastApplied(loc.project, loc.key);
        show("Desfazer alterações em " + last.files.join(", "));
        if (await ask("Digite desfazer para confirmar.") === "desfazer") { undoLastApply(loc.project, loc.key, last.id); show("Alteração desfeita."); }
      } finally { release(); }
      return 0;
    }
    fs.mkdirSync(path.dirname(loc.dir), { recursive: true, mode: 0o700 });
    unlock = lockFile(loc.dir + ".lock");
    const prior = openCopy(loc);
    if ((opt.review || opt.resume) && !prior) throw fault("CHAT_MISSING", "Não há cópia pendente nesta conversa.");
    if (prior) await returnLogin(loc); // left by a chat that was killed
    if (opt.review) return await review(loc, prior);
    if (prior && !opt.resume) throw fault("CHAT_PENDING", "Esta conversa tem uma cópia pendente. Use chat --resume ou chat --review.");
    show(describeProject(project));
    if (prior) show("Você retomará os arquivos da cópia. O histórico de mensagens pertence ao cliente.");
    const selected = await selectClient(opt);
    if (!selected) return 0;
    const { spec, client, account } = selected;
    const record = prior || createCopy(loc, opt["allow-tests"] === true);
    try { checkIsolation(loc); }
    catch (error) { if (!prior) discardCopy(loc, record); throw error; }
    show("Saia do cliente para voltar à revisão. Itens omitidos da cópia por tipo ou proteção de caminho: " + record.omitted);
    let login = await findLogin(client, account).catch(() => null);
    if (login) {
      // The folder may be on a file system that cannot hold the client's changes; the chat still works without it.
      const usable = sandbox(loc, { executable: "/bin/true", args: [] }, { capture: true, login }).ok;
      collectLogin(loc);
      if (!usable) { login = null; show("O login renovado nesta conversa não poderá ser guardado. Se o cliente pedir login depois, entre de novo."); }
    }
    let exit;
    try { exit = sandbox(loc, spec, { login }); }
    finally { await returnLogin(loc); }
    if (!exit.ok) throw fault("CHAT_INTERRUPTED", "O cliente foi interrompido. A cópia foi mantida para chat --review ou chat --resume.");
    return await review(loc, record);
  } catch (error) {
    show((error.code || "CHAT_ERROR") + " · " + (error.code ? error.message : "Confira as opções, o cliente e a raiz Git do projeto."));
    return 1;
  } finally { unlock?.(); }
}

module.exports = { handleChatCommand };
