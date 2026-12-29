import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const code=await readFile(resolve('code-oss/extensions/margin-tutor/src/claudeCode.ts'),'utf8');
const command=code.match(/const command = windows \? "([^"]+)"/)[1];
for (const [shell,args] of [
  [join(process.env.ProgramFiles,'Git/bin/bash.exe'),['--noprofile','--norc','-c',command]],
  ['pwsh.exe',['-NoProfile','-NonInteractive','-Command',command]]
]){
  let result='';
  const pipe='\\\\.\\pipe\\margin-'+randomUUID();
  const server=createServer(socket=>socket.on('data',data=>{result+=data;}));
  server.listen(pipe);await once(server,'listening');
  try {
    const tool=spawn(shell,args,{env:{...process.env,MARGIN_STATUS_NODE:process.execPath,MARGIN_STATUS_PIPE:pipe,
      MARGIN_STATUS_HELPER:resolve('margin/harness/claude-status.mjs')},timeout:20000});
    let text='';tool.stdout.on('data',data=>{text+=data;}); tool.stderr.on('data',data=>{text+=data;});
    tool.stdin.end(JSON.stringify({secret:'discard this',rate_limits:{five_hour:{used_percentage:22}}}));
    const [status]=await once(tool,'close');
    assert.equal(status,0,text);
    assert.match(text,/78% left/);
    assert.deepEqual(JSON.parse(result),[{period:'five_hour',used:22}]);
    console.log('PASS Claude usage pipe via',shell);
  } finally {server.close();}
}
