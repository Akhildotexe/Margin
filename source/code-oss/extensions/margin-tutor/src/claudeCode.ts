/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { locate } from './localProviders';
import { providerLaunch } from './providerPlatform';
import { createServer, Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { quoteShell } from './guidance';
import type { Limits, PiClient } from './piClient';

/**
 * The unmodified local CLI owns sign-in and all interaction. No prompt, API key
 * or account credential crosses this boundary. The per-session status line sends
 * numeric limit observations to a private socket or named pipe and nothing else.
 */
export class ClaudeCode implements vscode.Disposable {
	private readonly change = new vscode.EventEmitter<void>();
	readonly onDidChange = this.change.event;
	private readonly closed: vscode.Disposable;
	private executable?: string;
	private terminal?: vscode.Terminal;
	private socket?: Server;
	private directory?: string;
	private limits?: Limits;
	private error?: string;
	private starting = false;
	private disposed = false;

	constructor(private readonly pi: PiClient) {
		this.closed = vscode.window.onDidCloseTerminal(terminal => {
			if (terminal === this.terminal) {
				const failed = terminal.exitStatus?.code;
				this.reset();
				if (failed && failed !== 130) { this.error = vscode.l10n.t('The terminal session ended. Check your Claude Code installation and reopen it.'); }
				this.change.fire();
			}
		});
		void this.detect();
	}

	get state() {
		return this.executable ? { running: !!this.terminal, starting: this.starting, error: this.error, limits: this.limits } : undefined;
	}

	async detect(): Promise<void> {
		if (this.terminal || this.starting) { return; }
		const file = await locate('claude');
		if (!this.disposed && this.executable !== file) { this.executable = file; this.change.fire(); }
	}

	async open(): Promise<void> {
		if (this.terminal) { this.terminal.show(); return; }
		if (!this.executable || this.disposed || this.starting) { return; }
		if (!vscode.workspace.isTrusted) { await vscode.commands.executeCommand('workbench.trust.manage'); return; }
		const folders = vscode.workspace.workspaceFolders;
		if (!folders?.length) { await vscode.commands.executeCommand('workbench.action.files.openFolder'); return; }
		this.starting = true; this.error = undefined; this.change.fire();
		try {
			const folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick({ placeHolder: vscode.l10n.t('Choose a project for Claude Code') });
			if (!folder || this.disposed || folder.uri.scheme !== 'file') { return; }
			const start = vscode.l10n.t('Open terminal');
			const answer = await vscode.window.showInformationMessage(vscode.l10n.t('Open Claude Code in {0}?', folder.name), {
				modal: true,
				detail: vscode.l10n.t('Use your own sign-in inside Claude Code. For this session, Margin replaces the terminal status line to show plan limits after a reply. Your saved settings stay unchanged.\n\n{0}', this.executable)
			}, start);
			if (answer !== start || this.disposed || !vscode.workspace.isTrusted || !vscode.workspace.getWorkspaceFolder(folder.uri)) { return; }
			const windows = process.platform === 'win32';
			const directory = await mkdtemp(join(windows ? tmpdir() : '/tmp', 'margin-plan-'));
			if (this.disposed) { await rm(directory, { recursive: true, force: true }); return; }
			this.directory = directory;
			const address = windows ? '\\\\.\\pipe\\margin-' + randomUUID() : join(directory, 'usage.sock');
			const server: Server = this.socket = createServer(socket => {
				let buffer = '';
				socket.setTimeout(1500, () => socket.destroy());
				socket.on('error', () => socket.destroy());
				socket.setEncoding('utf8');
				socket.on('data', chunk => { buffer += chunk; if (buffer.length > 512) { socket.destroy(); } });
				socket.on('end', () => {
					if (server !== this.socket || buffer.length > 512) { return; }
					try { this.accept(JSON.parse(buffer)); } catch { /* Discard malformed samples. */ }
				});
			});
			await new Promise<void>((resolve, reject) => {
				server.once('error', reject);
				server.listen(address, () => { server.removeListener('error', reject); resolve(); });
			});
			if (this.disposed) { this.reset(); return; }
			server.on('error', () => { this.error = vscode.l10n.t('Plan updates stopped. Use /usage in the terminal.'); this.change.fire(); });
			const helper = join(this.pi.resources, 'Harness/claude-status.mjs');
			const command = windows ? "powershell.exe -NoProfile -NonInteractive -Command '& $env:MARGIN_STATUS_NODE $env:MARGIN_STATUS_HELPER $env:MARGIN_STATUS_PIPE'"
				: [this.pi.node, helper, address].map(quoteShell).join(' ');
			const settings = JSON.stringify({ statusLine: { type: 'command', command } });
			const file = join(directory, 'status.json');
			if (windows) { await writeFile(file, settings, { flag: 'wx' }); }
			this.terminal = vscode.window.createTerminal({
				name: 'Claude Code', ...providerLaunch(this.executable, ['--settings', windows ? file : settings], this.pi.node),
				env: windows ? { MARGIN_STATUS_NODE: this.pi.node, MARGIN_STATUS_HELPER: helper, MARGIN_STATUS_PIPE: address } : undefined,
				cwd: folder.uri, isTransient: true, iconPath: new vscode.ThemeIcon('terminal')
			});
			this.terminal.show();
		} catch {
			this.reset();
			this.error = vscode.l10n.t('Couldn’t start Claude Code. Check the installation and try again.');
			void vscode.window.showErrorMessage(this.error);
		} finally {
			this.starting = false; this.change.fire();
		}
	}

	private accept(input: unknown): void {
		if (!Array.isArray(input) || input.length > 3) { return; }
		const labels = new Map([['five_hour', '5h'], ['seven_day', vscode.l10n.t('Weekly')], ['spend_limit', vscode.l10n.t('Spend limit')]]);
		const windows: Limits['windows'] = [];
		for (const row of input) {
			const label = labels.get(row?.period);
			if (!label || !Number.isFinite(row.used) || row.used < 0 || row.used > 100) { continue; }
			if (row.reset !== undefined && (!Number.isFinite(row.reset) || row.reset * 1000 <= Date.now() || row.reset >= 8.64e12)) { continue; }
			labels.delete(row.period);
			windows.push({ label, usedPercent: row.used, resetsAt: row.reset ? row.reset * 1000 : undefined });
		}
		if (JSON.stringify(this.limits?.windows ?? []) === JSON.stringify(windows)) { return; }
		this.limits = windows.length ? { windows, updatedAt: Date.now() } : undefined;
		this.change.fire();
	}

	private reset(): void {
		this.terminal = undefined; this.limits = undefined;
		this.socket?.close(); this.socket = undefined;
		if (this.directory) { void rm(this.directory, { recursive: true, force: true }).catch(() => {}); this.directory = undefined; }
	}

	dispose(): void {
		this.disposed = true; this.closed.dispose(); this.change.dispose(); this.reset();
	}
}
