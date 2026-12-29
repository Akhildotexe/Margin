import { test } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
const helper=process.env.MARGIN_DESKTOP_TEST;
const check=input=>spawnSync(helper,['check-signin'],{input,timeout:10000}).status;
test('Windows browser accepts only the intended OAuth callback and unique fields',()=>{
  const url='https://auth.openai.com/oauth/authorize?response_type=code&state=demo&client_id=test&code_challenge=test&code_challenge_method=S256&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback';
  assert.equal(check(url),0);
  for(const bad of [url+'#x',url+'&state=repeated',url.replace('1455','8080'),url.replace('localhost','example.org'),url.replace('S256','plain'),url.replace('auth.openai.com','example.org')]) assert.equal(check(bad),1);
});
test('GPU counter is optional and never returns a fabricated reading',()=>{
  const result=spawnSync(helper,['gpu'],{encoding:'utf8',timeout:10000});
  assert.ok(result.status===0 || result.status===2);
  assert.ok(result.stdout==='' || (Number(result.stdout)>=0 && Number(result.stdout)<=100));
});
test('the packaged runner preserves input, diagnostics and Windows paths',async t=>{
  const cwd=await mkdtemp(join(tmpdir(),"Margin's Café & %test% "));
  t.after(()=>rm(cwd,{recursive:true,force:true,maxRetries:3}));
  for (const [name,language,source,exit] of [
    ['hello world.py','python','print("Hello",input())',0],
    ['hello & world.js','javascript','console.log("Hello Margo")',0],
    ['hello.ts','typescript','const name: string = "Margo";console.log("Hello",name)',0],
    ['fail.py','python','raise ValueError("Hello Margo")',1]
  ]) {
    const pipe='\\\\.\\pipe\\margin-test-'+randomUUID();
    let result='';
    const server=createServer(socket=>{socket.setEncoding('utf8');socket.on('data',c=>{result+=c;});});
    server.listen(pipe);await once(server,'listening');
    try {
      const file=join(cwd,name);await writeFile(file,source);
      const runner=process.env.MARGIN_RUNNER_TEST || resolve('margin/harness/run-windows.cjs');
      const child=spawn(process.execPath,[runner,language,file,join(cwd,'out.exe'),pipe],{cwd,timeout:12000});
      child.stdin.end('Margo\n');let text='';
      for(const stream of [child.stdout,child.stderr]) stream.on('data',c=>{text+=c;});
      const [code]=await once(child,'close');
      assert.equal(code,exit,text);assert.match(text,/Hello Margo/);assert.match(result,/Hello Margo/);
    } finally {server.close();}
  }
});
