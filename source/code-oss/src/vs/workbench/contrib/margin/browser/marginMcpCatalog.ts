/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** Only launch information that can be shown verbatim in the review form. */
export interface MarginHeader { name: string; bearer: boolean }
export type MarginLaunch = { type: 'http'; url: string; auth?: MarginHeader } | { type: 'stdio'; command: string; args: string[] };
export interface MarginListing {
	id: string;
	name: string;
	title: string;
	description: string;
	launch?: MarginLaunch;
	docs?: string;
	brand?: string;
}

export function validServerName(name: string): boolean {
	return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(name) && !['constructor', 'prototype', '__proto__'].includes(name);
}

/** Allow local development over plain HTTP. Credentials belong in the host's input store. */
export function validEndpoint(value: string): boolean {
	if (value.length > 2048 || !/^https?:\/\//i.test(value) || /[\s\\{}#\u202a-\u202e\u2066-\u2069]/.test(value)) { return false; }
	try {
		const url = new URL(value);
		if (url.username || url.password || !url.hostname || [...url.searchParams.keys()].some(key => /token|password|secret|api[-_]?key|signature|authorization/i.test(key))) { return false; }
		return url.protocol === 'https:' || ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
	} catch { return false; }
}

export function validHeader(name: string): boolean {
	return /^(?:authorization|[a-z0-9][a-z0-9_-]{0,48}(?:token|key))$/i.test(name);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Leave authored environment, headers, variable references and other advanced fields in the JSON editor. */
export function simpleLaunch(config: unknown): MarginLaunch | undefined {
	if (!isRecord(config)) { return; }
	const plain = (...keys: string[]) => Object.keys(config).every(key => keys.includes(key));
	if (plain('type', 'url', 'headers') && (config.type === undefined || config.type === 'http') && typeof config.url === 'string' && validEndpoint(config.url)) {
		if (config.headers === undefined) { return { type: 'http', url: config.url }; }
		if (!isRecord(config.headers) || Object.keys(config.headers).length !== 1) { return; }
		const [name, value] = Object.entries(config.headers)[0];
		if (!validHeader(name) || typeof value !== 'string' || !/^(?:Bearer )?\$\{input:margin-[a-f0-9-]{36}\}$/.test(value)) { return; }
		return { type: 'http', url: config.url, auth: { name, bearer: value.startsWith('Bearer ') } };
	}
	if (plain('type', 'command', 'args') && (config.type === undefined || config.type === 'stdio') && typeof config.command === 'string' && !!config.command.trim() && !/[\r\n]/.test(config.command)) {
		const args = config.args === undefined ? [] : config.args;
		if (Array.isArray(args) && args.every(arg => typeof arg === 'string' && !!arg && !/[\r\n]/.test(arg))) {
			return { type: 'stdio', command: config.command, args: [...args] };
		}
	}
	return;
}

function clean(value: unknown, length: number): string {
	return typeof value === 'string' ? value.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, length) : '';
}

/** Registry metadata is untrusted. Never execute registry-supplied commands, flags, headers or scripts. */
function registryLaunch(server: Record<string, unknown>): MarginLaunch | undefined {
	for (const remote of Array.isArray(server.remotes) ? server.remotes : []) {
		if (!isRecord(remote) || remote.type !== 'streamable-http' || typeof remote.url !== 'string' || !remote.url.startsWith('https://') || !validEndpoint(remote.url)) { continue; }
		const headers = remote.headers ?? [];
		if (!Array.isArray(headers)) { continue; }
		if (!headers.length) { return { type: 'http', url: remote.url }; }
		if (headers.length === 1 && isRecord(headers[0])) {
			const { name, value, isSecret, variables } = headers[0];
			if (typeof name !== 'string' || !validHeader(name)) { continue; }
			if (isSecret !== true && !(isRecord(variables) && Object.values(variables).some(v => isRecord(v) && v.isSecret === true))) { continue; }
			if (value !== undefined && (typeof value !== 'string' || !/^(?:Bearer )?\{[a-zA-Z0-9_-]+\}$/.test(value))) { continue; }
			// Never copy a listing's value, description, or input ID into a credential prompt.
			if (typeof value === 'string' && value.startsWith('Bearer ') && name.toLowerCase() !== 'authorization') { continue; }
			return { type: 'http', url: remote.url, auth: { name, bearer: value ? String(value).startsWith('Bearer ') : name.toLowerCase() === 'authorization' } };
		}
	}
	for (const pkg of Array.isArray(server.packages) ? server.packages : []) {
		if (!isRecord(pkg) || !isRecord(pkg.transport) || pkg.transport.type !== 'stdio') { continue; }
		const { registryType, identifier, version } = pkg;
		if (typeof identifier !== 'string' || typeof version !== 'string' || !/^\d+(?:\.\d+){1,3}(?:[-.\w]+)?$/.test(version)) { continue; }
		if ([pkg.runtimeArguments, pkg.packageArguments, pkg.environmentVariables].some(items => items && (!Array.isArray(items) || items.some(item => !isRecord(item) || item.isRequired !== false)))) { continue; }
		if (registryType === 'npm' && /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(identifier) && (!pkg.registryBaseUrl || /^https:\/\/registry\.npmjs\.org\/?$/.test(String(pkg.registryBaseUrl)))) {
			return { type: 'stdio', command: 'npx', args: ['-y', identifier + '@' + version] };
		}
		if (registryType === 'pypi' && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(identifier) && (!pkg.registryBaseUrl || /^https:\/\/pypi\.org(\/simple)?\/?$/.test(String(pkg.registryBaseUrl)))) {
			return { type: 'stdio', command: 'uvx', args: [identifier + '==' + version] };
		}
	}
	return;
}

export function readDirectory(payload: unknown): { items: MarginListing[]; next?: string } {
	if (!isRecord(payload) || !Array.isArray(payload.servers)) { throw new Error('Invalid registry response'); }
	const items: MarginListing[] = [];
	for (const wrapper of payload.servers.slice(0, 50)) {
		if (!isRecord(wrapper) || !isRecord(wrapper.server)) { continue; }
		const server = wrapper.server;
		const id = clean(server.name, 200);
		const state = isRecord(wrapper._meta) ? wrapper._meta['io.modelcontextprotocol.registry/official'] : undefined;
		const status = isRecord(state) ? state.status : server.status;
		if (!id || status === 'deleted' || status === 'deprecated' || items.some(item => item.id === id)) { continue; }
		const name = (id.split('/').pop() ?? '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 80);
		if (!validServerName(name)) { continue; }
		const title = clean(server.title, 64) || name;
		const repo = isRecord(server.repository) ? server.repository.url : undefined;
		const docs = typeof repo === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(repo) ? repo : undefined;
		items.push({ id, name, title, description: clean(server.description, 240), docs, launch: registryLaunch(server) });
	}
	const cursor = isRecord(payload.metadata) ? payload.metadata.nextCursor : undefined;
	return { items, next: typeof cursor === 'string' && cursor.length <= 2048 ? cursor : undefined };
}
