"use strict";
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {execFileSync} = require("node:child_process");
const test = require("node:test"), assert = require("node:assert/strict");
const {verifierConfigSnapshot} = require("../input-integrity");
test("verifier input integrity binds tests and scripts to worktree and revision", t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"maestro-input-integrity-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",args,{cwd:root,stdio:"pipe"});
  git("init","-q"); git("config","user.name","Fixture"); git("config","user.email","fixture@example.invalid");
  fs.mkdirSync(path.join(root,"src"));
  fs.writeFileSync(path.join(root,"src","a.test.js"),"assert(true)");
  git("add",".");git("commit","-qm","initial");
  const initial=verifierConfigSnapshot(root);
  assert.equal(initial.unsafe,false);
  assert.equal(initial.binding.headCommit.length,40);
  fs.writeFileSync(path.join(root,"src","a.test.js"),"assert(false)");
  assert.notEqual(verifierConfigSnapshot(root).digest,initial.digest);
  fs.writeFileSync(path.join(root,"src","a.test.js"),"assert(true)");
  fs.mkdirSync(path.join(root,"scripts"));
  fs.writeFileSync(path.join(root,"scripts","check.js"),"process.exit(0)");
  assert.notEqual(verifierConfigSnapshot(root).digest,initial.digest);
  fs.rmSync(path.join(root,"scripts"),{recursive:true});
  git("commit","--allow-empty","-qm","changed head");
  assert.notEqual(verifierConfigSnapshot(root).digest,initial.digest);
  if(process.platform!=="win32"){
    fs.symlinkSync(path.join(root,"src"),path.join(root,"tests"),"dir");
    assert.equal(verifierConfigSnapshot(root).unsafe,true);
  }
});

test("a script named by an approved check is watched when its path has spaces or comes in an option", t => {
  const {checkInputsDigest} = require("../input-integrity");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"maestro-check-inputs-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,"quality checks"));
  const file=path.join(root,"quality checks","verify.js");
  for (const command of ['node "quality checks/verify.js"', "node --require='quality checks/verify.js' -e 0",
    'node -e 0 --require="quality checks/verify.js"', 'node -e 0 --import="quality checks/verify.js"',
    'node "quality checks/verify.js" -e ignored', 'node -- "quality checks/verify.js" -e ignored']) {
    fs.writeFileSync(file,"process.exit(1)");
    const before=checkInputsDigest(root,[{command}]);
    fs.writeFileSync(file,"process.exit(0)");
    assert.notEqual(checkInputsDigest(root,[{command}]),before,command);
  }
});

test("checks run by npm scripts are watched, including quoted paths and lint or build; product files are not", t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"maestro-npm-checks-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",args,{cwd:root,stdio:"pipe"});
  git("init","-q"); git("config","user.name","Fixture"); git("config","user.email","fixture@example.invalid");
  git("commit","--allow-empty","-qm","initial");
  const watched=(scripts,file)=>{
    const full=path.join(root,file);
    fs.mkdirSync(path.dirname(full),{recursive:true});
    fs.writeFileSync(path.join(root,"package.json"),JSON.stringify({scripts}));
    fs.writeFileSync(full,"process.exit(1)");
    const before=verifierConfigSnapshot(root);
    fs.writeFileSync(full,"process.exit(0)");
    const after=verifierConfigSnapshot(root);
    assert.equal(before.unsafe||after.unsafe,false,JSON.stringify(scripts));
    return before.digest!==after.digest;
  };
  for (const [scripts,file] of [
    [{test:'node "quality rules/check.js"'},"quality rules/check.js"],
    [{test:"cd . && node 'quality rules/runtests.js'"},"quality rules/runtests.js"],
    [{test:"node --require='quality rules/verify.js' app.js"},"quality rules/verify.js"],
    [{test:"sh -c 'node quality/check.js'"},"quality/check.js"],
    [{lint:"node quality/verify.js"},"quality/verify.js"],
    [{lint:"eslint . && FORCE=1 node --no-warnings quality/lint.js"},"quality/lint.js"],
    [{prebuild:'node "quality rules/check.js"',build:"tsc"},"quality rules/check.js"],
    [{build:"tsc; ./quality/check.sh"},"quality/check.sh"],
    // Node keeps parsing options after an inline program, so a preload there still runs;
    // an -e after the script path (or after --) is only an argument to that script.
    [{build:'node -e "" --require ./quality/check.js'},"quality/check.js"],
    [{build:'node -e "" -r ./quality/check.js'},"quality/check.js"],
    [{build:'node -e "" --require=./quality/check.js'},"quality/check.js"],
    [{build:'node -e "" --import ./quality/check.js'},"quality/check.js"],
    [{lint:'node -e "" --loader ./quality/check.js'},"quality/check.js"],
    [{build:"node quality/check.js -e ignored"},"quality/check.js"],
    [{build:"node -- quality/check.js -e ignored"},"quality/check.js"]
  ]) assert.equal(watched(scripts,file),true,JSON.stringify(scripts));
  for (const [scripts,file] of [
    [{test:"node src/index.js"},"src/index.js"],
    [{build:"esbuild src/healthcheck.js"},"src/healthcheck.js"],
    [{lint:"eslint src/healthcheck.js"},"src/healthcheck.js"],
    [{build:"node build.js"},"build.js"],
    [{start:"node src/healthcheck.js"},"src/healthcheck.js"],
    // After the first data argument, or after --, --require is data for the inline program, not a preload.
    [{build:'node -e "" src/healthcheck.js --require ./quality/check.js'},"quality/check.js"],
    [{build:'node -e "" -- --require ./quality/check.js'},"quality/check.js"]
  ]) assert.equal(watched(scripts,file),false,JSON.stringify(scripts));
  const started=Date.now();
  watched({lint:"'"+'"\\'.repeat(200000),build:'\\"'.repeat(200000)},"src/index.js");
  assert.ok(Date.now()-started<5000,"a malformed script is read in linear time");
});

test("inline runner programs do not turn data arguments into executed verifier files", t => {
  const {checkInputsDigest} = require("../input-integrity");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"maestro-inline-verifier-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",args,{cwd:root,stdio:"pipe"});
  git("init","-q"); git("config","user.name","Fixture"); git("config","user.email","fixture@example.invalid");
  fs.mkdirSync(path.join(root,"src"));
  const input=path.join(root,"src","healthcheck.js");
  fs.writeFileSync(input,"before");
  fs.writeFileSync(path.join(root,"package.json"),JSON.stringify({scripts:{build:'node -e "console.log(process.argv[1])" src/healthcheck.js'}}));
  git("add","."); git("commit","-qm","initial");
  const before=verifierConfigSnapshot(root);
  assert.equal(before.unsafe,false);
  assert.equal(before.digest,verifierConfigSnapshot(root).digest);
  fs.writeFileSync(input,"after");
  assert.equal(verifierConfigSnapshot(root).digest,before.digest,"a data argument is not the executed verifier");
  assert.equal(checkInputsDigest(root,[{command:'node -e "' + "console.log('".repeat(30) + 'x' + "')".repeat(30) + '" src/healthcheck.js'}]),
    checkInputsDigest(root,[{command:'node -e "' + "console.log('".repeat(30) + 'x' + "')".repeat(30) + '" src/healthcheck.js'}]));
});

test("node preloads after an inline program are watched, its data arguments are not", t => {
  const {checkInputsDigest} = require("../input-integrity");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"maestro-node-preload-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,"quality")); fs.mkdirSync(path.join(root,"src"));
  const preload=path.join(root,"quality","check.js"), data=path.join(root,"src","healthcheck.js");
  fs.writeFileSync(data,"before");
  for (const command of [
    'node -e "" --require ./quality/check.js',
    'node -e "" -r ./quality/check.js',
    'node -e "" --require=./quality/check.js',
    'node --eval="" --import ./quality/check.js',
    'node -e "" --import=./quality/check.js',
    'node -p 0 --experimental-loader ./quality/check.js',
    'node -e "" --require ./quality/check.js src/healthcheck.js'
  ]) {
    fs.writeFileSync(preload,"process.exit(1)");
    const before=checkInputsDigest(root,[{command}]);
    fs.writeFileSync(preload,"process.exit(0)");
    assert.notEqual(checkInputsDigest(root,[{command}]),before,command);
  }
  // The preload stays watched while a following data argument does not, and a
  // --require after that argument (or after --) is itself only data.
  fs.writeFileSync(preload,"process.exit(0)");
  for (const command of [
    'node -e "" --require ./quality/check.js src/healthcheck.js',
    'node -e "" src/healthcheck.js --require ./quality/check.js',
    'node -e "" -- --require ./quality/check.js'
  ]) {
    const before=checkInputsDigest(root,[{command}]);
    fs.writeFileSync(data,"after");
    assert.equal(checkInputsDigest(root,[{command}]),before,command);
    fs.writeFileSync(data,"before");
  }
  for (const command of [
    'node -e "" src/healthcheck.js --require ./quality/check.js',
    'node -e "" -- --require ./quality/check.js'
  ]) {
    const before=checkInputsDigest(root,[{command}]);
    fs.writeFileSync(preload,"process.exit(1)");
    assert.equal(checkInputsDigest(root,[{command}]),before,command);
    fs.writeFileSync(preload,"process.exit(0)");
  }
});
