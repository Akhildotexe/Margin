/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter } from '../../../../base/common/event.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { getNodeValue, parseTree, ParseError, Node as JsonNode } from '../../../../base/common/json.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { autorun } from '../../../../base/common/observable.js';
import { basename, isEqual, joinPath } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { generateUuid } from '../../../../base/common/uuid.js';
import { localize } from '../../../../nls.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { mcpAccessConfig, McpAccessValue } from '../../../../platform/mcp/common/mcpManagement.js';
import { IWorkspaceContextService, IWorkspaceFolder } from '../../../../platform/workspace/common/workspace.js';
import { IWorkspaceTrustManagementService } from '../../../../platform/workspace/common/workspaceTrust.js';
import { IJSONEditingService, IJSONValue } from '../../../services/configuration/common/jsonEditing.js';
import { ITextFileService } from '../../../services/textfile/common/textfiles.js';
import { ContributionEnablementState, isContributionEnabled } from '../../chat/common/enablement.js';
import { IMcpServer, IMcpService, IMcpWorkbenchService, McpConnectionState, McpServerTransportType } from '../../mcp/common/mcpTypes.js';
import { isRecord, MarginLaunch, validEndpoint, validHeader, validServerName } from './marginMcpCatalog.js';

type Source = 'folder' | 'dot' | 'workspace' | 'cursor';
type Configs = Map<string, unknown>;

export class MarginProjectError extends Error { }

/** Scope every operation to one configuration file. A name alone does not identify a server. */
export class MarginMcpProject extends Disposable {
	readonly resource: URI;
	readonly label: string;
	private readonly path: string[];
	private readonly changed = this._register(new Emitter<void>());
	readonly onChange = this.changed.event;
	private readonly reload = this._register(new RunOnceScheduler(() => this.refresh(), 180));
	private revision = 0;
	private readonly live = new Map<string, IMcpServer>();
	configs: Configs = new Map();
	loaded = false;
	exists = false;
	error = '';

	constructor(
		readonly folder: IWorkspaceFolder,
		readonly source: Source,
		@IFileService private readonly files: IFileService,
		@ITextFileService private readonly textFiles: ITextFileService,
		@IJSONEditingService private readonly json: IJSONEditingService,
		@IWorkspaceContextService private readonly workspace: IWorkspaceContextService,
		@IWorkspaceTrustManagementService private readonly trust: IWorkspaceTrustManagementService,
		@IConfigurationService private readonly config: IConfigurationService,
		@IMcpService private readonly service: IMcpService,
		@IMcpWorkbenchService private readonly workbench: IMcpWorkbenchService,
	) {
		super();
		const relative = source === 'dot' ? '.mcp.json' : source === 'cursor' ? '.cursor/mcp.json' : '.vscode/mcp.json';
		this.resource = source === 'workspace' ? workspace.getWorkspace().configuration! : joinPath(folder.uri, relative);
		this.path = source === 'workspace' ? ['settings', 'mcp', 'servers'] : this.claudeFormat ? ['mcpServers'] : ['servers'];
		this.label = source === 'workspace' ? basename(this.resource) : folder.name + '/' + relative;
		this._register(files.onDidFilesChange(event => { if (event.contains(this.resource)) { this.reload.schedule(); } }));
		this._register(trust.onDidChangeTrust(() => this.changed.fire()));
		this._register(config.onDidChangeConfiguration(e => { if (e.affectsConfiguration(mcpAccessConfig)) { this.changed.fire(); } }));
		this._register(autorun(reader => {
			this.live.clear();
			for (const server of service.servers.read(reader)) {
				if (!isEqual(server.collection.presentation?.origin, this.resource)) { continue; }
				this.live.set(server.definition.label, server);
				server.connectionState.read(reader);
				server.enablement.read(reader);
				server.tools.read(reader);
				server.serverMetadata.read(reader);
			}
			this.changed.fire();
		}));
		this.refresh();
	}

	get claudeFormat(): boolean { return this.source === 'dot' || this.source === 'cursor'; }

	get restriction(): string {
		if (!this.workspace.getWorkspace().folders.some(f => isEqual(f.uri, this.folder.uri)) || (this.source === 'workspace' && !isEqual(this.resource, this.workspace.getWorkspace().configuration ?? undefined))) {
			return localize('mcp.removedFolder', "This folder has closed. Choose an open project.");
		}
		if (!this.trust.isWorkspaceTrusted()) { return localize('mcp.trust', "Trust this workspace before adding or starting servers."); }
		const access = this.config.getValue(mcpAccessConfig);
		if (access === McpAccessValue.None) { return localize('mcp.noAccess', "MCP access is disabled in settings."); }
		if (access === McpAccessValue.Registry) { return localize('mcp.onlyRegistry', "This profile only allows servers installed through its managed registry."); }
		return '';
	}

	server(name: string): IMcpServer | undefined { return this.live.get(name); }

	private async read(): Promise<Configs> {
		this.exists = await this.files.exists(this.resource);
		if (!this.exists) { return new Map(); }
		const text = (await this.files.readFile(this.resource, { limits: { size: 4 * 1024 * 1024 } })).value.toString().replace(/^\uFEFF/, '');
		const errors: ParseError[] = [];
		const tree = parseTree(text, errors, { allowTrailingComma: true });
		const problem = () => new MarginProjectError(localize('mcp.invalidConfig', "Check {0} for syntax errors or duplicate sections.", this.label));
		if (errors.length || tree?.type !== 'object') { throw problem(); }
		let entries: JsonNode | undefined = tree;
		for (const section of this.path) {
			const properties: JsonNode[] = entries?.children?.filter(property => property.children?.[0].value === section) ?? [];
			entries = properties[0]?.children?.[1];
			if (properties.length > 1 || (entries && entries.type !== 'object')) { throw problem(); }
		}
		const configs: Configs = new Map();
		for (const property of entries?.children ?? []) {
			const name: string = property.children![0].value;
			if (configs.has(name) || ['__proto__', 'prototype', 'constructor'].includes(name)) {
				throw new MarginProjectError(localize('mcp.duplicateConfig', "Resolve duplicate or reserved server names in mcp.json."));
			}
			configs.set(name, getNodeValue(property.children![1]));
		}
		return configs;
	}

	async refresh(): Promise<void> {
		const revision = ++this.revision;
		try {
			const configs = await this.read();
			if (revision !== this.revision) { return; }
			this.configs = configs;
			this.error = '';
		} catch (error) {
			if (revision !== this.revision) { return; }
			this.configs.clear();
			this.error = error instanceof MarginProjectError ? error.message : localize('mcp.readError', "Couldn’t read {0}. Check the file and its permissions.", this.label);
		}
		this.loaded = true;
		this.changed.fire();
	}

	/** Check the on-disk entry again just before a destructive edit or an explicit launch. */
	private async check(name: string, previous: unknown): Promise<void> {
		if (this.restriction) { throw new MarginProjectError(this.restriction); }
		if (this.textFiles.isDirty(this.resource)) { throw new MarginProjectError(localize('mcp.dirty', "Save your edits in {0} first.", this.label)); }
		const latest = await this.read();
		if (JSON.stringify(previous) !== JSON.stringify(latest.get(name))) {
			this.refresh();
			throw new MarginProjectError(localize('mcp.changed', "This entry has changed. Reopen it to review the latest version."));
		}
	}

	async change(name: string, previous: unknown, next: MarginLaunch | undefined, stop = false): Promise<void> {
		if (previous === undefined && (!validServerName(name) || !next)) { throw new MarginProjectError(localize('mcp.invalidName', "Choose a valid server name.")); }
		await this.check(name, previous);
		const server = this.server(name);
		if (server && McpConnectionState.isRunning(server.connectionState.get())) {
			if (!stop || next) { throw new MarginProjectError(localize('mcp.stopFirst', "Stop this server before editing it.")); }
			await server.stop();
			await this.check(name, previous);
		}
		if (previous === undefined) {
			if (this.configs.has(name)) { throw new MarginProjectError(localize('mcp.exists', "This project already has a server with that name.")); }
			// Code-OSS resolves configured servers by name across a multi-root workspace.
			// Refuse a collision instead of silently shadowing another folder's connection.
			const otherFolder = this.workbench.local.some(s => s.name === name && s.local && !isEqual(s.local.mcpResource, this.resource)
				&& !!this.workbench.getMcpConfigPath(s.local)?.workspaceFolder);
			if (otherFolder) { throw new MarginProjectError(localize('mcp.otherFolder', "A server in another folder already uses that name. Choose a different name.")); }
		}
		// Edit a single JSONC path. This keeps other servers, input definitions and comments intact.
		const edits: IJSONValue[] = [];
		let value: unknown = next;
		if (this.claudeFormat && next) {
			value = next.type === 'http' ? { url: next.url } : { command: next.command, args: next.args };
		}
		if (next?.type === 'http' && next.auth) {
			if (this.claudeFormat || !validEndpoint(next.url) || !validHeader(next.auth.name)) {
				throw new MarginProjectError(localize('mcp.invalidAuth', "Use the JSON editor for this authentication method."));
			}
			// Each server gets a fresh reference. A changed endpoint must never inherit another host's saved input.
			const id = 'margin-' + generateUuid();
			const host = new URL(next.url).host;
			const input = { id, type: 'promptString', password: true, description: localize('mcp.credential', "Token for {0} at {1}", name, host) };
			value = { type: 'http', url: next.url, headers: { [next.auth.name]: (next.auth.bearer ? 'Bearer ' : '') + '${input:' + id + '}' } };
			edits.push({ path: [...this.path.slice(0, -1), 'inputs', -1], value: input });
		}
		edits.push({ path: [...this.path, name], value });
		await this.json.write(this.resource, edits, true);
		await this.refresh();
		if (this.error || JSON.stringify(this.configs.get(name)) !== JSON.stringify(value)) {
			throw new MarginProjectError(this.error || localize('mcp.verify', "The change could not be verified. Check mcp.json."));
		}
		if (!this.claudeFormat) { await this.workbench.queryLocal(); }
	}

	async start(name: string, reviewed: unknown, server: IMcpServer, reconnect = false): Promise<void> {
		await this.check(name, reviewed);
		if (this.server(name) !== server || !isContributionEnabled(server.enablement.get())) {
			throw new MarginProjectError(localize('mcp.unavailable', "This server is unavailable. Check the project settings."));
		}
		if (reconnect && McpConnectionState.isRunning(server.connectionState.get())) {
			await server.stop();
			await this.check(name, reviewed);
		}
		const definition = server.readDefinitions().get().server;
		const launch = definition?.launch;
		if (this.server(name) !== server || !isContributionEnabled(server.enablement.get()) || !launch || !isRecord(reviewed) ||
			(launch.type === McpServerTransportType.HTTP
				? typeof reviewed.url !== 'string' || !isEqual(launch.uri, URI.parse(reviewed.url)) || JSON.stringify(launch.headers) !== JSON.stringify(Object.entries(reviewed.headers ?? {}))
				: launch.command !== reviewed.command || JSON.stringify(launch.args) !== JSON.stringify(reviewed.args ?? []) || JSON.stringify(launch.env) !== JSON.stringify(reviewed.env ?? {}) || launch.cwd !== reviewed.cwd || launch.envFile !== reviewed.envFile)) {
			throw new MarginProjectError(localize('mcp.sync', "The editor is still reading the new configuration. Try again in a moment."));
		}
		await server.start({ promptType: 'all-untrusted' });
	}

	async toggle(server: IMcpServer): Promise<void> {
		if (this.restriction || this.server(server.definition.label) !== server) { throw new MarginProjectError(this.restriction || localize('mcp.missing', "Server no longer available.")); }
		const enabled = isContributionEnabled(server.enablement.get());
		if (enabled && McpConnectionState.isRunning(server.connectionState.get())) { await server.stop(); }
		this.service.enablementModel.setEnabled(server.definition.id, enabled ? ContributionEnablementState.DisabledWorkspace : ContributionEnablementState.EnabledWorkspace);
	}
}
