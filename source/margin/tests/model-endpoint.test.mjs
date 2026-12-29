import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { apiBase, modelRequest } from '../../code-oss/extensions/margin-tutor/src/modelEndpoint.ts';

test('model endpoints permit loopback HTTP and secure remote URLs without embedded credentials', () => {
  assert.equal(apiBase('http://localhost:11434/v1/'), 'http://localhost:11434/v1');
  assert.equal(apiBase('http://[::1]:1234/v1'), 'http://[::1]:1234/v1');
  assert.equal(apiBase('https://example.org/v1/chat/completions'), 'https://example.org/v1');
  for (const url of ['http://localhost.example.com', 'http://192.168.0.42', 'https://key@example.org', 'file:///test', 'https://example.org?token=hidden', 'https://example.org/#fragment']) assert.equal(apiBase(url), undefined);
});

test('model discovery, optional secret, chat, cancellation and rejected redirects', async t => {
  const requests = [];
  const server = createServer(async (req, res) => {
    requests.push(req.url);
    assert.equal(req.headers.authorization, 'Bearer test-only');
    if (req.url === '/redirect/models') { res.writeHead(302,{ Location:'/unexpected' }); res.end(); return; }
    if (req.url === '/v1/models') { res.end(JSON.stringify({data:[{id:'model'},{id:'model'},{id:null}]})); return; }
    if (req.url === '/bad/models') { res.writeHead(401); res.end('sensitive'); return; }
    let message = '';
    for await (const chunk of req) message += chunk;
    assert.equal(JSON.parse(message).model, 'model');
    res.end(JSON.stringify({ choices: [{message:{content:'answer'}}] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const signal = AbortSignal.timeout(3000);
  assert.deepEqual(await modelRequest(base+'/v1','test-only',signal),['model']);
  assert.deepEqual(await modelRequest(base+'/v1','test-only',signal,{model:'model'}),['answer']);
  await assert.rejects(modelRequest(base+'/redirect','test-only',signal));
  await assert.rejects(modelRequest(base+'/bad','test-only',signal),/Model request failed/);
  await assert.rejects(modelRequest(base+'/v1','test-only',AbortSignal.abort()));
  assert.deepEqual(requests,['/v1/models','/v1/chat/completions','/redirect/models','/bad/models']);
});

test('custom protocols use the correct routes and keys and return only the assistant text',async t=>{
  const server=createServer(async(req,res)=>{
    const path=req.url;
    const key='fixture-test';
    let data='';
    for await(const part of req) data+=part;
    const send = value=>res.end(JSON.stringify(value));
    if(path==='/v1beta/models') return send({models:[{name:'models/gemini-test',supportedGenerationMethods:['generateContent']},{name:'models/embed',supportedGenerationMethods:['embedContent']}]});
    const body=JSON.parse(data);
    if(path==='/v1/messages'){
      assert.equal(req.headers['x-api-key'],key);assert.equal(req.headers.authorization,undefined);
      assert.equal(body.system,'teach');assert.equal(body.messages[0].content,'input');
      return send({content:[{type:'thinking',text:'hidden'},{type:'text',text:'reply'}]});
    }
    if(path==='/v1/responses'){
      assert.equal(req.headers.authorization,'Bearer '+key);
      assert.equal(body.store,false);assert.equal(body.instructions,'teach');assert.equal(body.input,'input');
      return send({output:[{type:'reasoning'},{type:'message',content:[{type:'output_text',text:'reply'}]}]});
    }
    assert.equal(path,'/v1beta/models/gemini-test:generateContent');
    assert.equal(req.headers['x-goog-api-key'],key);assert.equal(req.headers.authorization,undefined);
    assert.equal(body.systemInstruction.parts[0].text,'teach');assert.equal(body.contents[0].parts[0].text,'input');
    send({candidates:[{content:{parts:[{thought:true,text:'hidden'},{text:'reply'}]}}]});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const signal=AbortSignal.timeout(4000);
  assert.deepEqual(await modelRequest(base+'/v1beta','fixture-test',signal,undefined,'gemini'),['gemini-test']);
  for(const api of ['responses','anthropic','gemini']){
    const [reply]=await modelRequest(base+(api==='gemini'?'/v1beta':'/v1'),'fixture-test',signal,
      {model:'gemini-test',messages:[{role:'system',content:'teach'},{role:'user',content:'input'}]},api);
    assert.equal(reply,'reply');
  }
});
