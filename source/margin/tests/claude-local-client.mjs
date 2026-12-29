// Exercise the user's unmodified client against a loopback-only, synthetic Messages API.
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { askClaudeCode } from '../../code-oss/extensions/margin-tutor/src/claudeTutor.ts';
const file = process.argv[2];
assert.ok(file?.startsWith('/'));
const home = await mkdtemp(join(tmpdir(),'margin-test-claude-'));
let calls=0;
const server=createServer(async(req,res)=>{
  if (!req.url.startsWith('/v1/messages')) { res.writeHead(404);res.end();return; }
  let data='';
  for await (const part of req) data+=part;
  const request=JSON.parse(data);
  assert.match(JSON.stringify(request.messages),/fixture context/);
  assert.equal(request.tools?.length || 0,0);
  calls++;
  const msg={id:'msg_test',type:'message',role:'assistant',model:request.model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:5,output_tokens:0}};
  if(!request.stream) return res.end(JSON.stringify({...msg,content:[{type:'text',text:'client OK'}],stop_reason:'end_turn'}));
  res.writeHead(200,{'Content-Type':'text/event-stream','cache-control':'no-cache'});
  const emit=(type,fields)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n');
  emit('message_start',{message:msg});
  emit('content_block_start',{index:0,content_block:{type:'text',text:''}});
  emit('content_block_delta',{index:0,delta:{type:'text_delta',text:'client OK'}});
  emit('content_block_stop',{index:0});
  emit('message_delta',{delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:3}});
  emit('message_stop',{});
  res.end();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
  process.env={ HOME:home, CLAUDE_CONFIG_DIR:home, PATH:'/usr/bin:/bin', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',
    ANTHROPIC_BASE_URL:'http://127.0.0.1:'+server.address().port, ANTHROPIC_API_KEY:'local-fixture-only' };
  assert.equal(await askClaudeCode(file,'sonnet','Teach the learner.',{question:'fixture context'},AbortSignal.timeout(18000)),'client OK');
  assert.ok(calls>0);
  console.log('PASS installed Claude Code used local endpoint, received synthetic context and returned text without tools');
}finally{
  server.close();server.closeAllConnections();
  await rm(home,{recursive:true,force:true,maxRetries:4});
}
