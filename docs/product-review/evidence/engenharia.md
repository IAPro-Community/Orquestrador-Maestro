# Engenharia · pareceres e reprodução

Coleta de 24/12/2026. A comparação usa o código da tag `v1.3.1` (`ee00b86`) e a cópia de trabalho de `6c5a685`, incluindo o modelo do host OMP ainda fora do Git. Os números da segunda coluna podem mudar se a cópia for alterada. A comparação mede árvores de código, não o conteúdo do tarball.

## Pareceres por disciplina

Cada parecer usa sua própria pergunta de decisão. São análises especializadas da mesma auditoria, sem atribuição a avaliadores humanos externos.

- **Arquiteto** · Preservaria o processo local e o Bridge. A integração por stdio já permite clientes distintos, e um novo serviço acrescentaria configuração sem demanda demonstrada. A primeira fronteira interna útil separa decisão de resultado e efeitos do executor (EVD-E01). Confiança alta na estrutura, baixa em escala futura.
- **Staff Engineer** · Priorizaria testes do comportamento atual antes de extrair o executor. Mudanças menores nos hooks já eliminariam a dependência recíproca (EVD-E03), mas o ganho potencial do executor é superior se novas regras continuarem entrando nele. Confiança alta na medição, média no retorno.
- **Segurança** · Condicionaria expansão de escrita ao encerramento verificável do processo e à distinção entre sucesso e entrega. Antes de promover a interface, exigiria estado explícito de reversão e retenção explicada ao usuário (EVD-E04 e EVD-E06). Uma tela mais simples que omita incerteza aumenta o risco operacional.
- **DevOps** · Resolveria primeiro a cadeia do site e verificaria o SHA da release com os três lockfiles (EVD-E05). A decomposição interna pode esperar. Consideraria suporte por plataforma comprovado apenas por jornada e versão. Confiança alta nos arquivos, limitada para as configurações fora do GitHub público.

## Evidências de inspeção

| ID | Como conferir na raiz do clone | Leitura |
|---|---|---|
| EVD-E01 | Script abaixo e `runtime/application/maestro-application.js`, linhas 461–642 e 780–1336 | Concentração de decisões no ciclo do Run |
| EVD-E02 | `runtime/store/json-file-run-store.js`, 74–79, 605–706, 770–906 | Releitura por operação, serialização integral e recuperação de lock |
| EVD-E03 | Script abaixo, `scripts/harness-hook.js`, 116–117 e imports em `runtime/integrations/harness` | Um componente com dependências recíprocas |
| EVD-E04 | `runtime/interaction/apply-result.js`, 38–74 e `result-lifecycle.js`, 35–51 | Persistir a reversão pode falhar sem mudar o resultado de aplicação |
| EVD-E05 | Rodar `npm audit --package-lock-only --json` em cada raiz com npm 10.9.2. Contar `metadata.vulnerabilities` e URLs únicas de objetos em `vulnerabilities.*.via` | [Contagens e fontes dos avisos](../09-security-audit.md) |
| EVD-E06 | [Relato de certificação](../../product/REAL_PROVIDER_CERTIFICATION.md), ensaios de 23/12 nos SHAs `7c9ede3` e `edf9ab1` | Evidência anterior de execução real, não repetida aqui |
| EVD-E07 | `cli/commands/ops.js`, 105–156 e 306–334. Comparar `git show v1.3.1:cli/commands/ops.js` | Consentimento padrão e leitura de configuração parcial |
| EVD-E08 | `git grep -n 'uses:' -- .github/workflows`, `security.yml`, `release.yml`, `pages.yml` | Distribuição, permissões declaradas e gates |

## Reproduzir a análise estática

Na raiz, com Node 22 e TypeScript 5.9.3 instalados, passe o bloco abaixo à entrada padrão de `node`. Para a tag, troque `["ls-files","-co","--exclude-standard",` por `["ls-tree","-r","--name-only","v1.3.1","--",` e `fs.readFileSync(file,"utf8")` por `cp.execFileSync("git",["show","v1.3.1:"+file],{encoding:"utf8"})`. O script só lê arquivos. O algoritmo e as limitações estão em [Qualidade](../08-code-quality-audit.md).

```js
const ts = require("typescript"), fs = require("fs"), path = require("path"), cp = require("child_process");
const files = cp.execFileSync("git", ["ls-files","-co","--exclude-standard","bin","cli","runtime","scripts","site/src","benchmark-harness/src","orquestrador/lib","orquestrador/bin"], {encoding:"utf8"}).trim().split("\n").filter(f=>/\.([cm]?js|jsx|ts)$/.test(f)&&!f.includes("__tests__/")&&!f.endsWith(".test.js"));
const graph = new Map(files.map(f=>[f,new Set()])), incoming = new Set(), funcs=[], blocks=new Map(), counts={};
for(const file of files){
 const src = fs.readFileSync(file,"utf8"), tree=ts.createSourceFile(file,src,ts.ScriptTarget.Latest,true);
 const lines=src.trimEnd().split("\n"), part=file.split("/")[0], size=counts[part]??=[0,0];
 size[0]++;size[1]+=lines.length;
 const code=lines.map((s,i)=>[s.trim(),i+1]).filter(([s])=>s&&!/^(\/\/|\/\*|\*)/.test(s));
 for(let i=0;i+8<=code.length;i++){
  const key=code.slice(i,i+8).map(x=>x[0]).join("\n");
  if(!blocks.has(key))blocks.set(key,[]);
  blocks.get(key).push([file,code[i][1]]);
 }
 function visit(n,fn,depth=0){
  let name = n.moduleSpecifier || (ts.isCallExpression(n)&&["require","import"].includes(n.expression.getText(tree))&&n.arguments[0]);
  if(name&&ts.isCallExpression(name)&&name.expression.getText(tree)==="path.join"&&name.arguments[0]?.getText(tree)==="rootDir"&&name.arguments.slice(1).every(ts.isStringLiteral))
   name=ts.factory.createStringLiteral("./"+path.relative(path.dirname(file),path.join(...name.arguments.slice(1).map(x=>x.text))));
  if(name && ts.isStringLiteral(name) && name.text.startsWith(".")){
   const stem=path.join(path.dirname(file),name.text);
   const dep=[stem,stem.replace(/\.js$/,".ts"),...[".js",".ts",".jsx",".mjs","/index.js","/index.ts"].map(s=>stem+s)].find(s=>graph.has(s));
   if(dep){graph.get(file).add(dep);incoming.add(dep)}
  }
  if(ts.isFunctionLike(n)&&n.body){
   const line=p=>tree.getLineAndCharacterOfPosition(p).line+1;
   fn={file,start:line(n.getStart()),name:n.name?.getText()||n.parent.name?.getText()||"(callback)",lines:line(n.end)-line(n.getStart())+1,cc:1,load:0};
   funcs.push(fn);depth=0;
  }
  if(fn){
   const decision=ts.isIfStatement(n)||ts.isIterationStatement(n,false)||ts.isConditionalExpression(n)||ts.isCatchClause(n)||ts.isCaseClause(n);
   const logic=ts.isBinaryExpression(n)&&["&&","||","??"].includes(n.operatorToken.getText(tree));
   if(decision||logic){fn.cc++;fn.load+=1+(decision?depth++:0)}
  }
  ts.forEachChild(n,c=>visit(c,fn,depth));
 }
 visit(tree);
}
const reaches=(from,target,seen=new Set())=>{
 if(seen.has(from))return false;
 seen.add(from);
 for(const to of graph.get(from))if(to===target||reaches(to,target,seen))return true;
 return false;
};
const cyclic=files.filter(f=>reaches(f,f));
const components=new Set(cyclic.map(f=>cyclic.filter(g=>reaches(f,g)&&reaches(g,f)).join(" ")));
const cross=[...blocks.values()].filter(v=>new Set(v.map(p=>p[0])).size>1), pairs={};
for(const v of cross){
 const k=[...new Set(v.map(p=>p[0]))].sort().join(" ");
 pairs[k]=(pairs[k]||0)+1;
}
console.log(counts,funcs.length,funcs.filter(f=>f.cc>20).length,funcs.filter(f=>f.lines>100).length);
console.table(funcs.sort((a,b)=>b.cc-a.cc).slice(0,12));
console.log("edges", [...graph.values()].reduce((s,v)=>s+v.size,0),"components",[...components]);
console.log("runtime leaves without import",files.filter(f=>!incoming.has(f)&&f.startsWith("runtime/")));
console.log("duplicate windows",cross.length,Object.entries(pairs).sort((a,b)=>b[1]-a[1]).slice(0,10));
```
