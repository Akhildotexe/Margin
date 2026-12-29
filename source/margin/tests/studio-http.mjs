// Ephemeral loopback MCP transport for the desktop integration test. No external service.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

export async function exerciseHttp({ recovery, config, p, market, launch, click, fill, row, press, until, snap }) {
  const fixtureValue = 'fixture-never-save-in-project';
  const received = [];
  let unavailable = !!recovery;
  const http = createServer(async (request, response) => {
    if (request.method !== 'POST') { response.writeHead(405).end(); return; }
    let body = '';
    for await (const chunk of request) body += chunk;
    const { method, id, params } = JSON.parse(body);
    received.push({ method, authorized: request.headers.authorization === 'Bearer ' + fixtureValue });
    if (unavailable) { response.writeHead(503, { 'Content-Type': 'text/plain' }).end('Testing recovery'); return; }
    if (id === undefined) { response.writeHead(202).end(); return; }
    const result = method === 'initialize' ? {
      protocolVersion: params.protocolVersion, capabilities: { tools: {} },
      serverInfo: { name: 'Reading list', version: '1.0.0' }, instructions: 'Search the reading list for this project.',
    } : method === 'tools/list' ? { tools: [{ name: 'list_titles', description: 'List recent titles.', inputSchema: { type: 'object' } }] } : {};
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  try {
    await writeFile(config, JSON.stringify({ inputs: [{ type: 'promptString', id: 'original', description: 'Sample' }], servers: {} }));
    await launch();
    await click('Add server');
    await fill('Server name', 'reading-list');
    await fill('Server URL', 'http://127.0.0.1:' + http.address().port + '/mcp');
    if (recovery) {
      await click('Add to project');
      await row('reading-list').getByText('Start', { exact: true }).click();
      await click('Start server');
      await row('reading-list').getByText('Connection failed', { exact: true }).waitFor({ timeout: 15000 });
      assert.ok(await row('reading-list').getByRole('button', { name: 'View connection log' }).isVisible());
      const contents = await readFile(config, 'utf8');
      await click('About reading-list');
      const badge = market.locator('.mm-status.failed');
      await badge.waitFor();
      assert.notEqual(await badge.evaluate(el => getComputedStyle(el).color),
        await market.locator('.mm-detail-heading .mm-copy span').evaluate(el => getComputedStyle(el).color),
        'failed connection is indistinguishable from muted text');
      await snap('recovery', '.margin-mcp');
      unavailable = false;
      await click('Reconnect');
      await click('Reconnect now');
      await row('reading-list').getByText('1 tool', { exact: true }).waitFor({ timeout: 15000 });
      await market.getByText('1 of 1 connected', { exact: true }).waitFor();
      assert.ok(received.filter(call => call.method === 'initialize').length >= 2);
      assert.equal(await readFile(config, 'utf8'), contents);
      await click('About reading-list');
      await market.getByText('Connected', { exact: true }).waitFor();
      await snap('recovered', '.margin-mcp');
      await click('Back');
      await row('reading-list').getByText('Stop', { exact: true }).click();
      await row('reading-list').getByText('Stopped', { exact: true }).waitFor();
      console.log('PASS unavailable HTTP endpoint, visible failure, successful reconnect with unchanged configuration');
      return;
    }
    await market.getByRole('combobox', { name: 'Authentication' }).selectOption('bearer');
    await snap('token-setup', '.margin-mcp');
    await click('Add to project');
    await row('reading-list').waitFor();
    const json = JSON.parse(await readFile(config, 'utf8'));
    assert.equal(json.inputs[0].id, 'original');
    const input = json.inputs[1];
    assert.ok(input.password);
    assert.equal(input.type, 'promptString');
    assert.equal(json.servers['reading-list'].headers.Authorization, 'Bearer $' + '{input:' + input.id + '}');
    assert.deepEqual(received, []);
    await row('reading-list').getByText('Start', { exact: true }).click();
    await click('Start server');
    const prompt = p.locator('.quick-input-widget input:visible').first();
    await prompt.waitFor({ timeout: 12000 });
    assert.equal(await prompt.getAttribute('type'), 'password');
    await prompt.fill(fixtureValue);
    await press('Enter');
    await row('reading-list').getByText('1 tool', { exact: true }).waitFor({ timeout: 15000 });
    await until(() => received.some(e => e.method === 'tools/list'));
    assert.ok(received.filter(e => e.method === 'initialize' || e.method === 'tools/list').every(e => e.authorized));
    assert.ok(!(await readFile(config, 'utf8')).includes(fixtureValue));
    assert.ok(!(await market.innerText()).includes(fixtureValue));
    await click('About reading-list');
    await click('Uninstall');
    await click('Remove from project');
    await market.getByText('reading-list removed.', { exact: true }).waitFor();
    assert.deepEqual(JSON.parse(await readFile(config, 'utf8')).servers, {});
    console.log('PASS loopback HTTP, masked prompt, Authorization header, uninstall while connected');
  } finally {
    http.closeAllConnections();
    http.close();
  }
}
