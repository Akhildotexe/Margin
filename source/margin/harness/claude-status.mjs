// Claude Code invokes this for one interactive terminal only. Never forward
// status-line input. It can include paths, workspace data and conversation IDs.
import { createConnection } from 'node:net';

export function reportUsage(input, now = Date.now()) {
  const result = [];
  for (const period of ['five_hour', 'seven_day', 'spend_limit']) {
    const reading = input?.rate_limits?.[period];
    if (!Number.isFinite(reading?.used_percentage) || reading.used_percentage < 0 || reading.used_percentage > 100) continue;
    const reset = reading.resets_at;
    if (reset != null && (!Number.isFinite(reset) || reset * 1000 <= now || reset >= 8.64e12)) continue;
    result.push({ period, used: reading.used_percentage, reset: reset ?? undefined });
  }
  return result;
}

if (import.meta.main) {
  try {
    let raw = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      raw += chunk;
      if (raw.length > 1_000_000) throw new Error();
    }
    const values = reportUsage(JSON.parse(raw));
    raw = '';
    const labels = { five_hour: '5h', seven_day: 'Weekly', spend_limit: 'Spend' };
    const display = values.map(value => labels[value.period] + ' ' + Math.round(100 - value.used) + '% left').join('  ·  ');
    console.log(display || 'Claude Code  ·  /usage for your plan');
    const socket = createConnection(process.argv[2]);
    socket.on('error', () => socket.destroy());
    socket.setTimeout(900, () => socket.destroy());
    socket.once('connect', () => socket.end(JSON.stringify(values)));
  } catch { /* A malformed input or closed host must not disrupt an interactive session. */ }
}
