/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { providerEnv, providerLaunch } from './providerPlatform.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function claudeModel(value: string): boolean {
	return /^[a-zA-Z0-9][a-zA-Z0-9._:/\[\]-]{0,159}$/.test(value);
}

export class ClaudeLimitError extends Error {
	readonly period: 'weekly' | 'session' | 'usage';

	constructor(period: 'weekly' | 'session' | 'usage') {
		super('Claude Code usage limit');
		this.period = period;
	}
}

// Only the installed Claude Code client handles authentication. Use a fresh,
// tool-free print session. Project text goes over stdin, never into argv.
export async function askClaudeCode(file: string, model: string, system: string, context: object, signal: AbortSignal, node = process.execPath): Promise<string> {
	signal.throwIfAborted();
	if (!claudeModel(model)) { throw new Error('Invalid Claude model'); }
	const cwd = await mkdtemp(join(tmpdir(), 'margin-tutor-'));
	try {
		const args = ['--print', '--safe-mode', '--no-session-persistence', '--disable-slash-commands',
			'--strict-mcp-config', '--tools', '', '--output-format', 'json', '--system-prompt', system];
		if (model !== 'default') { args.push('--model', model); }
		return await new Promise<string>((resolve, reject) => {
			const fail = () => reject(new Error(signal.aborted ? 'cancelled' : 'Claude Code request failed'));
			const launch = providerLaunch(file, args, node);
			const child = execFile(launch.shellPath, launch.shellArgs, {
				cwd, signal, encoding: 'utf8', timeout: 120_000, maxBuffer: 4_000_000,
				windowsHide: true, env: providerEnv()
			}, (error, stdout) => {
				if (signal.aborted) { fail(); return; }
				try {
					const reply = JSON.parse(stdout);
					if (reply.type !== 'result' || typeof reply.result !== 'string') { fail(); return; }
					// The CLI returns a structured result even on a non-zero exit.
					// Classify known failures without exposing its diagnostics.
					if (error || reply.is_error) {
						const match = /\b(weekly|session|usage|rate) limit\b/i.exec(reply.result);
						const period = match?.[1].toLowerCase();
						if (period) { reject(new ClaudeLimitError(period === 'weekly' || period === 'session' ? period : 'usage')); }
						else { fail(); }
						return;
					}
					resolve(reply.result);
				} catch { fail(); }
			});
			child.stdin?.on('error', () => child.kill());
			child.stdin?.end(JSON.stringify(context));
		});
	} finally {
		await rm(cwd, { recursive: true, force: true }).catch(() => {});
	}
}
