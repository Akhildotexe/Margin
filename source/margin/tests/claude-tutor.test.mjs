import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { askClaudeCode, claudeModel } from '../../code-oss/extensions/margin-tutor/src/claudeTutor.ts';
import prompts from '../harness/prompts.cjs';

test('Claude Code receives isolated chat, lesson, check, review and inline requests, suppresses diagnostics and cancels', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'margin-claude-test-'));
  t.after(() => rm(folder, {recursive:true, force:true}));
  const file = process.platform === 'win32' ? resolve('margin/tests/claude-terminal-fixture.mjs') : join(folder,'claude');
  if (process.platform !== 'win32') await writeFile(file, '#!/bin/sh\nexec "' + process.execPath + '" "' + resolve('margin/tests/claude-terminal-fixture.mjs') + '" "$@"\n',{mode:0o700});
  const run = (kind,question='',signal=AbortSignal.timeout(4000)) => {
    const request={kind,question,format:kind==='chat'?'chat':kind==='complete'?'complete':'guidance'};
    return askClaudeCode(file,'sonnet',prompts.promptFor(request),prompts.contextFor(request),signal);
  };
  assert.equal(await run('chat','Hello Claude'),'Claude answered with sonnet.');
  for(const kind of ['guide','review','hint','check']) assert.equal(JSON.parse(await run(kind)).reason,'Claude checked the loop.');
  assert.equal(await run('complete'),'return answer;');
  await assert.rejects(run('chat','fail'), {message:'Claude Code request failed'});
  for (const [question,period] of [['weekly','weekly'],['session','session'],['rate','usage']]) {
    await assert.rejects(run('chat',question), {message:'Claude Code usage limit',period});
  }
  await assert.rejects(run('chat','wait',AbortSignal.timeout(250)), /cancelled/);
  for (const name of ['--tools','a b','../bad','-x','']) assert.equal(claudeModel(name),false);
  for (const name of ['sonnet','opus','haiku','default','claude-sonnet-4-6','sonnet[1m]']) assert.ok(claudeModel(name));
});
