/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { providerLaunch, windowsProvider } from './providerPlatform';

export const providers = [
	{ id: 'antigravity', name: 'Antigravity', binary: 'agy', setup: 'https://antigravity.google/' },
	{ id: 'opencode', name: 'OpenCode', binary: 'opencode', setup: 'https://opencode.ai/docs/' },
	{ id: 'gemini', name: 'Gemini CLI', binary: 'gemini', setup: 'https://github.com/google-gemini/gemini-cli' },
	{ id: 'copilot', name: 'GitHub Copilot CLI', binary: 'copilot', setup: 'https://github.com/github/copilot-cli' }
];

// Never resolve commands from a project's PATH or accept arguments from a workspace.
export async function locate(binary: string): Promise<string | undefined> {
	if (vscode.env.remoteName) { return; }
	if (process.platform === 'win32') { return windowsProvider(binary); }
	if (process.platform !== 'darwin') { return; }
	for (const dir of [join(homedir(), '.local/bin'), join(homedir(), '.bun/bin'), join(homedir(), '.opencode/bin'), '/opt/homebrew/bin', '/usr/local/bin']) {
		const file = join(dir, binary);
		try {
			await access(file, constants.X_OK);
			if ((await stat(file)).isFile()) { return file; }
		} catch { /* Continue searching known locations. */ }
	}
	return undefined;
}

/** Each agent owns its own authentication, prompts and usage display. */
export class LocalProviders implements vscode.Disposable {
	constructor(private readonly node: string) { }
	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChange = this.changed.event;
	private readonly terminals = new Map<string, vscode.Terminal>();
	private readonly closed = vscode.window.onDidCloseTerminal(terminal => {
		for (const [id, current] of this.terminals) {
			if (current === terminal) { this.terminals.delete(id); this.changed.fire(); }
		}
	});
	private installed = new Set<string>();
	private revision = 0;
	private opening = false;
	private disposed = false;

	get state() {
		return providers.map(({ id, name }) => ({ id, name, installed: this.installed.has(id) || this.terminals.has(id), running: this.terminals.has(id) }));
	}

	async detect(): Promise<void> {
		const revision = ++this.revision;
		const detected = await Promise.all(providers.map(async item => await locate(item.binary) ? item.id : undefined));
		if (this.disposed || revision !== this.revision) { return; }
		const installed = new Set(detected.filter((id): id is string => !!id));
		if (installed.size !== this.installed.size || [...installed].some(id => !this.installed.has(id))) {
			this.installed = installed; this.changed.fire();
		}
	}

	async open(id: unknown): Promise<void> {
		const item = providers.find(provider => provider.id === id);
		if (!item || this.disposed || this.opening) { return; }
		const current = this.terminals.get(item.id);
		if (current) { current.show(); return; }
		const folders = vscode.workspace.workspaceFolders;
		if (!folders?.length) { await vscode.commands.executeCommand('workbench.action.files.openFolder'); return; }
		if (!vscode.workspace.isTrusted) { await vscode.commands.executeCommand('workbench.trust.manage'); return; }
		this.opening = true;
		try {
			const folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
			if (!folder || folder.uri.scheme !== 'file') { return; }
			const file = await locate(item.binary);
			if (!file) {
				await this.detect();
				void vscode.window.showWarningMessage(vscode.l10n.t('Couldn’t find {0}. Open Usage to set it up.', item.name));
				return;
			}
			const start = vscode.l10n.t('Open terminal');
			const answer = await vscode.window.showInformationMessage(vscode.l10n.t('Open {0} in {1}?', item.name, folder.name), {
				modal: true, detail: vscode.l10n.t('This agent can access your project. Manage sign-in and usage in its terminal.\n\n{0}', file)
			}, start);
			if (answer !== start || this.disposed || !vscode.workspace.isTrusted || !vscode.workspace.getWorkspaceFolder(folder.uri)) { return; }
			const terminal = vscode.window.createTerminal({ name: item.name, ...providerLaunch(file, [], this.node), cwd: folder.uri, isTransient: true });
			this.terminals.set(item.id, terminal);
			terminal.show(); this.changed.fire();
		} finally { this.opening = false; }
	}

	dispose(): void {
		this.disposed = true;
		this.closed.dispose(); this.changed.dispose(); this.terminals.clear();
	}
}
