import { homedir } from 'node:os';
import { join, win32 } from 'node:path';
import { stat } from 'node:fs/promises';

// Resolve only known user or machine installs. Never execute a workspace's .cmd shim.
function windowsDirectories(): string[] {
	const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
	const roaming = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
	const programs = process.env.ProgramFiles || 'C:\\Program Files';
	return [
		join(homedir(), '.local/bin'), join(homedir(), '.bun/bin'), join(homedir(), '.opencode/bin'),
		join(local, 'Microsoft/WinGet/Links'), join(local, 'Programs/Antigravity/bin'), join(local, 'Programs/Claude'),
		join(roaming, 'npm'), join(programs, 'nodejs'), join(programs, 'GitHub Copilot'), join(programs, 'Git/cmd'),
		join(programs, 'Git/bin'), join(process.env.SystemRoot || 'C:\\Windows', 'System32')
	].filter(dir => win32.isAbsolute(dir) && !dir.startsWith('\\\\'));
}

export async function windowsProvider(binary: string): Promise<string | undefined> {
	const scripts = new Map([
		['claude', '@anthropic-ai/claude-code/cli.js'], ['gemini', '@google/gemini-cli/dist/index.js'],
		['copilot', '@github/copilot/npm-loader.js'], ['opencode', 'opencode-ai/bin/opencode']
	]);
	if (!scripts.has(binary) && binary !== 'agy') { return; }
	for (const dir of windowsDirectories()) {
		const script = scripts.get(binary);
		const candidates = [join(dir, binary + '.exe')];
		if (script) { candidates.push(join(dir, 'node_modules', script)); }
		for (const file of candidates) {
			if (await stat(file).then(info => info.isFile(), () => false)) { return file; }
		}
	}
	return undefined;
}

export function providerLaunch(file: string, args: string[], node: string) {
	return process.platform === 'win32' && !file.toLowerCase().endsWith('.exe')
		? { shellPath: node, shellArgs: [file, ...args] } : { shellPath: file, shellArgs: args };
}

export function providerEnv(): NodeJS.ProcessEnv {
	const env = { ...process.env };
	for (const key of Object.keys(env)) { if (key.toUpperCase() === 'PATH') { delete env[key]; } }
	env.PATH = process.platform === 'win32' ? windowsDirectories().join(';')
		: [homedir() + '/.local/bin', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(':');
	return env;
}
