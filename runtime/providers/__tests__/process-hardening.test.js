"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {detectExecutable,safeEnvironment,startProcess}=require("../process-execution");
test("provider version probe has a bounded timeout",async()=>{
 const r=await detectExecutable({executable:process.execPath,args:["-e","setInterval(()=>{},1000)","--"],providerId:"fixture",timeoutMs:200});
 assert.equal(r.installed,false);assert.equal(r.error,"DETECTION_TIMEOUT");
});
test("credential-shaped environment keys are stripped case-insensitively",()=>{
 const env=safeEnvironment({my_service_token:"fixture",my_password:"fixture",SAFE_FIXTURE:"yes"});
 assert.equal(env.my_service_token,undefined);assert.equal(env.my_password,undefined);assert.equal(env.SAFE_FIXTURE,"yes");
});
test("timeout cannot become successful execution even if process ignores SIGTERM",{skip:process.platform==="win32"},async()=>{
 const h=startProcess({executable:process.execPath,args:["-e","process.on('SIGTERM',()=>{});setInterval(()=>{},1000)","--"],providerId:"fixture",request:{prompt:"fixture",timeoutMs:500}});
 const r=await h.result;assert.equal(r.timedOut,true);assert.notEqual(r.exitCode,0);
});
test("a provider process is never spawned after the approved deadline",async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"maestro-deadline-"));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const marker=path.join(root,"launched");
 const launch=deadline=>startProcess({executable:process.execPath,args:["-e","require('fs').writeFileSync(process.argv[1],'x')",marker],providerId:"fixture",request:{prompt:"fixture",timeoutMs:20000,deadline}});
 assert.throws(()=>launch(Date.now()-1),{code:"GOAL_DEADLINE_EXPIRED",message:/No call was made/});
 assert.equal(fs.existsSync(marker),false);
 const r=await launch(Date.now()+20000).result;
 assert.equal(r.exitCode,0);assert.equal(fs.existsSync(marker),true);
});


test("cancellation wins over a later timeout before a stubborn provider exits",{skip:process.platform==="win32"},async()=>{
 const h=startProcess({executable:process.execPath,args:["-e","process.on('SIGTERM',()=>{});setInterval(()=>{},1000)","--"],providerId:"fixture",request:{prompt:"fixture",timeoutMs:250}});
 setTimeout(()=>h.cancel(),100);
 const r=await h.result;assert.equal(r.cancelled,true);assert.equal(r.timedOut,false);
});
