/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { lstat, open, readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { parse as parseJson, type ParseError } from 'jsonc-parser';

type Launch = { type: 'http'; url: string } | { type: 'stdio'; command: string; args: string[] };
interface Found {
	name: string;
	sources: string[];
	scope: 'project' | 'mentioned' | 'shared';
	remote: boolean;
	disabled: boolean;
	launch?: Launch;
}
interface Findings { servers: Found[]; children: { name: string; servers: string[] }[]; warnings: string[] }

const configs = [
	'.cursor/mcp.json', '.codex/config.toml', '.claude/settings.json',
	'.claude/settings.local.json', '.gemini/settings.json', '.vscode/settings.json'
];
const instructions = ['CLAUDE.md', 'AGENTS.md'];
const record = (value: unknown): Record<string, unknown> =>
	value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const validName = (name: string) => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(name)
	&& !['__proto__', 'constructor', 'prototype'].includes(name);

// Only fixed paths under the chosen root. Don't follow symlinks or read pipes/devices.
async function read(root: string, relative: string, limit: number): Promise<string | undefined> {
	const parts = relative.split('/');
	let path = root;
	try {
		for (const part of parts.slice(0, -1)) {
			path = join(path, part);
			if (!(await lstat(path)).isDirectory()) { return; }
		}
		path = join(path, parts.at(-1)!);
		if (!(await lstat(path)).isFile()) { return; }
		const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const info = await file.stat();
			if (!info.isFile() || info.size > limit) { throw new Error('Unexpected file size or type'); }
			const data = Buffer.alloc(info.size);
			const { bytesRead } = await file.read(data, 0, info.size, 0);
			return data.toString('utf8', 0, bytesRead).replace(/^\uFEFF/, '');
		} finally { await file.close(); }
	} catch (error) {
		if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) { return; }
		throw error;
	}
}

async function config(root: string, path: string): Promise<Record<string, unknown>> {
	const text = await read(root, path, 2 * 1024 * 1024);
	if (text === undefined) { return {}; }
	if (path.endsWith('.toml')) { return record(parseToml(text)); }
	const errors: ParseError[] = [];
	const value = parseJson(text, errors, { allowTrailingComma: true });
	if (errors.length || !value || Array.isArray(value) || typeof value !== 'object') { throw new Error('Invalid configuration'); }
	return value;
}

function entries(data: Record<string, unknown>, path: string) {
	if (path.endsWith('.toml')) { return record(data.mcp_servers); }
	if (path === '.vscode/settings.json') { return record(record(data.mcp).servers); }
	if (path === '.vscode/mcp.json') { return record(data.servers); }
	return record(data.mcpServers);
}

// Never return raw configs, environment values, headers, arbitrary arguments or private URLs.
// Only plain endpoints and bare package launches can prefill the review form.
function publicLaunch(data: Record<string, unknown>): Launch | undefined {
	const plain = (...keys: string[]) => Object.keys(data).every(key => keys.includes(key));
	if (data.enabled === false || data.disabled === true) { return; }
	if (typeof data.url === 'string' && (data.type === undefined || data.type === 'http')
		&& plain('type', 'url', 'enabled') && /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?(?:\/(?:api|mcp|v\d+|sse|http))*\/?$/i.test(data.url)) {
		try {
			const endpoint = new URL(data.url);
			if (endpoint.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(endpoint.hostname)) {
				return { type: 'http', url: data.url };
			}
		} catch { /* Offer manual setup. */ }
	}
	if ((data.command === 'npx' || data.command === 'uvx') && (data.type === undefined || data.type === 'stdio')
		&& plain('type', 'command', 'args', 'enabled') && Array.isArray(data.args)) {
		const args = data.args;
		if ((args.length === 1 || (args.length === 2 && data.command === 'npx' && args[0] === '-y'))
			&& typeof args.at(-1) === 'string' && /^(?:@[\w.-]+\/)?[a-z0-9][\w.-]*(?:@(?:latest|\d+(?:\.\d+)*))?$/i.test(args.at(-1))) {
			return { type: 'stdio', command: data.command, args: [...args] };
		}
	}
	return undefined;
}

async function mentions(folder: string, names: string[]): Promise<Set<string>> {
	const found = new Set<string>();
	for (const file of instructions) {
		const text = await read(folder, file, 256 * 1024).catch(() => undefined);
		if (!text) { continue; }
		// Text can only promote an existing entry. It never supplies a URL or command.
		for (const line of text.split('\n')) {
			if (!/mcp/i.test(line)) { continue; }
			const tokens = new Set(line.toLowerCase().split(/[^a-z0-9.-]+/).map(token => token.replace(/\.$/, '')));
			for (const name of names) {
				if (tokens.has(name.toLowerCase()) || line.toLowerCase().includes('mcp__' + name.toLowerCase() + '__')) { found.add(name); }
			}
		}
	}
	return found;
}

export async function discoverProjectMcps(root: string, home: string): Promise<Findings> {
	const result: Findings = { servers: [], children: [], warnings: [] };
	const project = new Set<string>();
	const register = (values: Record<string, unknown>, source: string, scope: 'project' | 'shared') => {
		for (const [name, value] of Object.entries(values)) {
			if (!validName(name) || result.servers.length >= 250) { continue; }
			const data = record(value);
			const remote = typeof data.url === 'string' || typeof data.httpUrl === 'string';
			if (!remote && typeof data.command !== 'string') { continue; }
			const id = name.toLowerCase();
			if (scope === 'shared' && project.has(id)) { continue; }
			if (scope === 'project') { project.add(id); }
			const launch = publicLaunch(data);
			const disabled = data.enabled === false || data.disabled === true;
			const same = result.servers.find(other => other.name.toLowerCase() === id && other.scope === scope && other.remote === remote
				&& other.disabled === disabled && JSON.stringify(other.launch) === JSON.stringify(launch));
			if (same) { same.sources.push(source); }
			else { result.servers.push({ name, sources:[source], scope, remote, launch, disabled }); }
		}
	};
	const load = async (folder: string, path: string, label: string) => {
		try { return await config(folder, path); }
		catch { result.warnings.push('Couldn’t read ' + label + '. Check the file format or permissions.'); return {}; }
	};
	for (const path of configs) { register(entries(await load(root, path, path), path), path, 'project'); }
	const claude = await load(home, '.claude.json', 'Claude Code settings');
	const key = (path: string) => process.platform === 'win32' ? path.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase() : path;
	const projects = new Map(Object.entries(record(claude.projects)).map(([path, value]) => [key(path), value]));
	const projectServers = (path: string) => record(record(projects.get(key(path))).mcpServers);
	register(projectServers(root), 'Claude Code · project', 'project');
	register(record(claude.mcpServers), 'Claude Code', 'shared');
	for (const [path, label] of [
		['.cursor/mcp.json', 'Cursor'], ['.codex/config.toml', 'Codex'], ['.gemini/settings.json', 'Gemini'],
		[(process.platform === 'win32' ? 'AppData/Roaming' : 'Library/Application Support') + '/Claude/claude_desktop_config.json', 'Claude Desktop']
	]) {
		register(entries(await load(home, path, label + ' settings'), path), label, 'shared');
	}
	const shared = result.servers.filter(s => s.scope === 'shared').map(s => s.name);
	const refs = await mentions(root, shared);
	for (const server of result.servers) {
		if (server.scope === 'shared' && refs.has(server.name)) { server.scope = 'mentioned'; }
	}

	// One level only. Child configurations never become servers of the parent.
	const skip = new Set(['node_modules', 'vendor', 'target', 'dist', 'out', 'build', 'coverage', 'Library']);
	const directories = (await readdir(root, { withFileTypes: true }).catch(() => []))
		.filter(d => d.isDirectory() && !d.name.startsWith('.') && !d.name.endsWith('.app') && !skip.has(d.name))
		.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 80);
	for (let offset = 0; offset < directories.length; offset += 6) {
		await Promise.all(directories.slice(offset, offset + 6).map(async dir => {
			const folder = join(root, dir.name);
			const names = new Set(Object.keys(projectServers(folder)).filter(validName));
			for (const path of ['.mcp.json', '.vscode/mcp.json', ...configs]) {
				const data = await config(folder, path).catch(() => ({}));
				for (const name of Object.keys(entries(data, path)).filter(validName)) { names.add(name); }
			}
			const labels = [...names];
			for (const name of await mentions(folder, shared)) {
				if (!names.has(name)) { labels.push(name + ' (mentioned)'); }
			}
			if (labels.length) { result.children.push({ name: dir.name, servers: labels.slice(0, 20) }); }
		}));
	}
	result.children.sort((a, b) => a.name.localeCompare(b.name));
	return result;
}
