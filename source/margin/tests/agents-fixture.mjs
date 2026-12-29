// Synthetic identifiers only. The fixture log records routing decisions and no message text or keys.
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
const send = data => process.stdout.write(JSON.stringify(data) + '\n');
const now = () => Date.now();
const start = () => send({ id: 'startup', type: 'status', subscription: true, piModels: [{id:'fixture-pi', name:'Test Pi',provider:'fixture'}], models: [{ id: 'gpt-5.6-sol', name: 'ChatGPT' }, {id:'test-replacement', name:'Replacement model'}] });
let pulls = 0, expireOnRefresh = false;
start();
createInterface({ input: process.stdin }).on('line', line => {
  const req = JSON.parse(line);
  const { id, type, model, agent = 'chatgpt' } = req;
  appendFileSync(process.env.MARGIN_FIXTURE_LOG, JSON.stringify({
    type, agent, model, kind: req.kind, automatic: req.automatic, passedKey: !!req.apiKey
  }) + '\n');
  if (type === 'codex_usage') {
    if (expireOnRefresh) return send({ id, type: 'error', issue: 'expired', message: 'Sign in again to view ChatGPT usage.' });
    if (++pulls === 2) return send({ id, type: 'error', message: 'ChatGPT usage is unavailable. Try refreshing or check your plan online.' });
    return send({ id, type: 'profile', profile: { limits: { plan: 'plus', updatedAt: now(), windows: [
      { label: '5h', usedPercent: 24, resetsAt: now() + 10799980 },
      { label: 'Weekly', usedPercent: 42, resetsAt: now() + 429240000 },
    ] } } });
  }
  if (type !== 'prompt' || agent !== 'chatgpt' || req.apiKey) return;
  if (req.piProvider === 'fixture' && model === 'fixture-pi') return send({id, type:'done', text:'Pi replied locally.'});
  if (req.question === 'check usage') expireOnRefresh = true;
  if (req.question === 'unsupported model') return send({id, type:'error', message:"The 'test' model is not supported when using Codex with a ChatGPT account. private-diagnostic"});
  send({ id, type: 'done', text: 'Divide the total by the length of the array.' });
});
