"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { git } = require("../runtime/interaction/session-scope");
const { locate, openCopy, createCopy, inspectCopy, applyCopy, discardCopy } = require("../runtime/interaction/chat-workspace");
const { launchSpec, checkIsolation, sandbox, verifyCopy } = require("../runtime/interaction/chat-host");
const { undoLastApply } = require("../runtime/interaction/apply-result");
const cli = path.resolve(__dirname, "../bin/maestro-cli.js");

function project(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-chat-"));
  const root = path.join(tmp, "projeto ç"), home = path.join(tmp, "maestro");
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  const run = (...args) => git(root, ...args);
  const write = (file, value) => fs.writeFileSync(path.join(root, file), value);
  run("init", "-q"); run("config", "core.autocrlf", "false"); write("a.js", "base\n"); write(".env", "SYNTHETIC=omitted");
  write("package.json", JSON.stringify({scripts:{test:"node check.js"}}));
  write("check.js", "require('node:fs').writeFileSync('a.js', 'check-only');process.exit(0)");
  run("add", "-A"); run("-c", "user.name=QA", "-c", "user.email=test@localhost", "commit", "-qm", "initial");
  write("a.js", "staged\n"); run("add", "a.js"); write("a.js", "local\n"); write("new.js", "new\n");
  return { root, home, loc:locate(root, "first", home), write, run };
}

test("native chat is opt-in, discoverable, and requires an interactive terminal", t => {
  const {root, home} = project(t);
  for (const [args, pattern, code] of [[["--help"],/chat/,0], [["chat","--help"],/--resume/,0],
    [["chat","codex"],/CHAT_TTY/,1], [["chat","--review","--model","bad"],/CHAT_OPTIONS/,1]]) {
    const child = spawnSync(process.execPath, [cli,...args], {cwd:root, encoding:"utf8", env:{...process.env,MAESTRO_HOME:home}});
    assert.equal(child.status,code,child.stderr); assert.match(child.stdout,pattern);
  }
  assert.equal(fs.existsSync(home),false);
});

test("chat starts at the local working tree, preserves the index and supports scoped undo", t => {
  const {loc, run, root, home} = project(t);
  const before = run("ls-files","-s");
  const record = createCopy(loc);
  assert.equal(openCopy(locate(root, "second", home)),null);
  assert.equal(fs.existsSync(path.join(loc.tree, ".env")),false);
  assert.equal(git(loc.tree,"remote"),"");
  assert.equal(fs.readFileSync(path.join(loc.tree,"a.js"),"utf8"),"local\n");
  assert.equal(fs.readFileSync(path.join(loc.tree,"new.js"),"utf8"),"new\n");
  fs.writeFileSync(path.join(loc.tree,"a.js"),"proposed\n");
  fs.writeFileSync(path.join(loc.tree,"add.js"),"created\n");
  const view = inspectCopy(loc,record);
  assert.deepEqual(view.files.map(f=>f.path),["a.js","add.js"]);
  assert.equal(fs.readFileSync(path.join(root,"a.js"),"utf8"),"local\n");
  assert.equal(openCopy(loc).id,record.id);
  const applied = applyCopy(loc,record,view);
  assert.equal(applied.undoAvailable, true);
  assert.equal(fs.readFileSync(path.join(root,"a.js"),"utf8"),"proposed\n");
  assert.equal(run("ls-files","-s"),before);
  assert.throws(()=>undoLastApply(root,"other"),{code:"UNDO_CONFLICT"});
  undoLastApply(root,loc.key);
  assert.equal(fs.existsSync(path.join(root,"add.js")),false);
  assert.equal(fs.readFileSync(path.join(root,"a.js"),"utf8"),"local\n");
  discardCopy(loc,record);
  assert.equal(openCopy(loc),null);
});

test("modified review, local conflicts, protected inputs and metadata corruption all block chat application", t => {
  const {loc,write} = project(t);
  const record = createCopy(loc), file = path.join(loc.tree,"a.js");
  fs.writeFileSync(file,"approved\n");
  const proposal = inspectCopy(loc,record);
  fs.writeFileSync(file,"replaced\n");
  assert.throws(()=>applyCopy(loc,record,proposal), {code:"APPLY_STALE"});
  write("a.js","later\n");
  assert.throws(()=>applyCopy(loc,record,inspectCopy(loc,record)), {code:"APPLY_LOCAL_CHANGES"});
  for (const name of ["package.json","file.test.js",".env","AGENTS.md"]) {
    const target = path.join(loc.tree,name), prior = fs.existsSync(target) && fs.readFileSync(target);
    fs.writeFileSync(target,"forbidden\n");
    assert.throws(()=>inspectCopy(loc,record), {code:"CHAT_SCOPE"});
    if (prior) fs.writeFileSync(target,prior); else fs.unlinkSync(target);
  }
  fs.writeFileSync(loc.file,"{");
  assert.throws(()=>discardCopy(loc,record), {code:"CHAT_INVALID"});
  assert.ok(fs.existsSync(loc.tree));
});

test("chat uses the selected client, never auto-approves and validates model and account", () => {
  const choose = (id, model, account) => launchSpec({id, version:"2.4.6", installed:true}, model, account);
  const acct = {provider:"claude",profile:"slot",via:"nexus",bin:"nexus"};
  assert.deepEqual(choose("claude","sonnet",acct),{executable:"nexus",args:["claude:slot","--","--model","sonnet"]});
  assert.deepEqual(choose("codex"),{executable:"codex",args:[]});
  assert.deepEqual(choose("opencode").args,["--standalone"]);
  assert.throws(()=>choose("opencode","local/id"),{code:"CHAT_MODEL_IN_CLIENT"});
  assert.deepEqual(launchSpec({id:"opencode", version:"1.18.30", installed:true}, "local/id").args,["--model","local/id"]);
  assert.throws(()=>choose("claude","--bad"),{code:"CHAT_MODEL"});
  assert.throws(()=>choose("codex","default",acct),{code:"ACCOUNT_PROVIDER_MISMATCH"});
  assert.throws(()=>choose("other"),{code:"CHAT_HOST"});
});

test("chat checks do not see the folders where credentials are kept", {
  skip: process.env.MAESTRO_CHAT_E2E !== "1" ? "requires Linux bubblewrap with overlay, set MAESTRO_CHAT_E2E=1" : false
}, t => {
  const {loc} = project(t);
  // Outside /tmp, which the sandbox always replaces.
  const user = fs.mkdtempSync("/var/tmp/maestro-chat-home-");
  t.after(()=>fs.rmSync(user,{recursive:true,force:true}));
  fs.mkdirSync(path.join(user,".ssh"));
  fs.writeFileSync(path.join(user,".ssh/id"),"synthetic-key"); fs.writeFileSync(path.join(user,"notes.txt"),"visible");
  const orig = process.env;
  process.env = {...orig,NEXUS_REAL_HOME:user};
  t.after(()=>{process.env=orig;});
  createCopy(loc);
  const read = name => sandbox(loc,{executable:"/bin/cat",args:[path.join(user,name)]},{check:true});
  assert.deepEqual([read("notes.txt").ok,read("notes.txt").diagnostic],[true,"visible"]);
  const secret = read(".ssh/id");
  assert.equal(secret.ok,false); assert.doesNotMatch(secret.diagnostic,/synthetic-key/);
});

test("native sandbox hides checkout, protects Git and user settings, and discards test output", {
  skip: process.env.MAESTRO_CHAT_E2E !== "1" ? "requires Linux bubblewrap with overlay, set MAESTRO_CHAT_E2E=1" : false
}, t => {
  const {loc,root,home} = project(t);
  const orig = process.env;
  process.env = {...orig,HOME:home,NEXUS_REAL_HOME:home};
  t.after(()=>{process.env=orig;});
  const record = createCopy(loc);
  checkIsolation(loc);
  const probe = sandbox(loc,{executable:process.execPath,args:["-e",[
    "const fs=require('node:fs'), assert=require('node:assert/strict')",
    "assert.equal(fs.existsSync("+JSON.stringify(path.join(root,"a.js"))+"),false)",
    "assert.throws(()=>fs.writeFileSync("+JSON.stringify(path.join(root,"a.js"))+",'bad'))",
    "assert.throws(()=>fs.writeFileSync('.git/HEAD','bad'))",
    "fs.writeFileSync(process.env.HOME+'/ephemeral','ok')",
    "fs.writeFileSync('a.js','candidate')"
  ].join(";")]},{capture:true});
  assert.equal(probe.ok,true,probe.diagnostic);
  assert.equal(fs.existsSync(path.join(home,"ephemeral")),false);
  assert.equal(fs.readFileSync(path.join(root,"a.js"),"utf8"),"local\n");
  assert.equal(verifyCopy(loc,record).verified,true);
  // A script that rewrites a proposed file cannot pass: that version is not the one that would be applied.
  assert.equal(verifyCopy(loc,record,[{path:"a.js"}]).ok,false);
  assert.equal(verifyCopy(loc,record,[{path:"new.js"}]).verified,true);
  // A check sees installed packages, but no host socket directory and no terminal to type into.
  fs.mkdirSync(path.join(root,"node_modules/dep"),{recursive:true});
  fs.writeFileSync(path.join(root,"node_modules/dep/index.js"),"module.exports='installed'");
  fs.mkdirSync(path.join(home,".docker/desktop"),{recursive:true});
  const check = sandbox(loc,{executable:process.execPath,args:["-e",[
    "const fs=require('node:fs'), assert=require('node:assert/strict')",
    "assert.deepEqual(fs.readdirSync('/run'),[])",
    "assert.deepEqual(fs.readdirSync("+JSON.stringify(path.join(home,".docker"))+"),[])",
    "assert.throws(()=>fs.openSync('/dev/tty','r+'))",
    "assert.equal(require(process.cwd()+'/node_modules/dep'),'installed')",
    "fs.writeFileSync('node_modules/dep/index.js','changed')"
  ].join(";")]},{check:true});
  assert.equal(check.ok,true,check.diagnostic);
  assert.equal(fs.readFileSync(path.join(root,"node_modules/dep/index.js"),"utf8"),"module.exports='installed'");
  assert.equal(fs.existsSync(path.join(loc.tree,"node_modules")),false);
  assert.equal(fs.readFileSync(path.join(loc.tree,"a.js"),"utf8"),"candidate");
});

test("a corrupted session cannot disable verification on a retained chat", t => {
  const {loc} = project(t);
  const record = createCopy(loc);
  fs.writeFileSync(path.join(loc.tree,"a.js"),"edited\n");
  fs.writeFileSync(loc.file, JSON.stringify({...record,checks:[]}));
  assert.throws(()=>inspectCopy(loc,openCopy(loc)),{code:"CHAT_INVALID"});
  assert.ok(fs.existsSync(loc.tree));
  fs.writeFileSync(loc.file, JSON.stringify({...record,allowTests:"yes"}));
  assert.throws(()=>openCopy(loc),{code:"CHAT_INVALID"});
  assert.ok(fs.existsSync(loc.tree));
});

test("project-level credential configuration files stay out of native and session copies", async t => {
  const {loc,root,write,run,home} = project(t);
  const names = [".npmrc",".pypirc",".netrc","local/.npmrc","local/.docker/config.json","local/.kube/config","local/.git-credentials"];
  fs.mkdirSync(path.join(root,"local/.docker"),{recursive:true});
  fs.mkdirSync(path.join(root,"local/.kube"));
  for (const name of names) write(name,"synthetic marker only\n");
  run("add", ".npmrc",".pypirc");
  run("-c","user.name=QA","-c","user.email=test@localhost","commit","-qm","synthetic");
  createCopy(loc);
  const {WorkspaceManager}=require("../runtime/workspaces");
  const {path:workspace}=await new WorkspaceManager({sessionRootDirectory:path.join(home,"worktrees")})
    .createSessionWorktree({repositoryPath:root,projectId:"p",sessionId:"s",includeWorkingTree:true});
  for (const name of names) {
    assert.equal(fs.existsSync(path.join(loc.tree,name)),false,name);
    assert.equal(fs.existsSync(path.join(workspace,name)),false,name);
    assert.equal(fs.readFileSync(path.join(root,name),"utf8"),"synthetic marker only\n");
  }
});
