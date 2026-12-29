// A real, disposable stdio MCP server for the packaged desktop smoke test.
// Only arithmetic and in-memory fixture responses. No credentials, shell or network.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const log = process.argv[2];
const number = { type: 'number' };
const tools = [
  { name: 'add', description: 'Add two numbers and show the sum.',
    inputSchema: { type: 'object', properties: { left: number, right: number }, required: ['left', 'right'] } },
  { name: 'subtract', description: 'Find the difference between two numbers.',
    inputSchema: { type: 'object', properties: { left: number, right: number }, required: ['left', 'right'] } },
  { name: 'give_example', description: 'Show a worked arithmetic example.',
    inputSchema: { type: 'object', properties: {} } },
];
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  appendFileSync(log, JSON.stringify({ method, pid: process.pid, name: params?.name }) + '\n');
  if (id === undefined) continue;
  let result;
  if (method === 'initialize') {
    result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} },
      serverInfo: { name: 'Workshop calculator', version: '1.0.0' },
      instructions: 'Check your math, subtract a discount or walk through a worked example. All calculations run locally.' };
  } else if (method === 'tools/list') {
    result = { tools };
  } else if (method === 'tools/call') {
    const { left, right } = params.arguments;
    const text = params.name === 'add' ? left + ' + ' + right + ' = ' + (left + right)
      : params.name === 'subtract' ? left + ' − ' + right + ' = ' + (left - right)
      : 'Start with 24, subtract 10, and you have 14 left.';
    result = { content: [{ type: 'text', text }] };
  } else if (method === 'ping') { result = {}; }
  const message = result ? { result } : { error: { code: -32601, message: 'Unknown method' } };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...message }) + '\n');
}
