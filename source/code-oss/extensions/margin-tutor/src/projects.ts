/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Agent } from './agents';
import { planProject, ProjectPlan, StartStyle, writeProject } from './starter';

type Handoff = Pick<ProjectPlan, 'file' | 'goal' | 'next' | 'style'> & { path: string; created: number; agent?: Agent };

const waiting = 'margin.start.pending:';
const lifetime = 24 * 60 * 60 * 1000;

/** Keep the directory, sample contents and confirmation together in this window. */
export class ProjectSetup {
	private readonly defaultParent = join(homedir(), 'Margin Projects');
	private parent = this.defaultParent;
	private draft?: { id: string; plan: ProjectPlan; path?: string };
	private creating = false;

	constructor(private readonly context: vscode.ExtensionContext) { }

	plan(idea: unknown, style: unknown, language: unknown) {
		if (this.creating || typeof idea !== 'string' || (style !== 'tutor' && style !== 'build')) { return; }
		const plan = planProject(idea, style, typeof language === 'string' ? language : undefined);
		const id = randomUUID();
		this.draft = { id, plan };
		return { id, folder: plan.folder, file: plan.file, language: plan.language, intro: plan.intro, parent: this.parent, defaultParent: this.parent === this.defaultParent };
	}

	async chooseLocation(id: unknown) {
		if (this.creating || this.draft?.id !== id || !this.draft?.plan) { return; }
		const selected = await vscode.window.showOpenDialog({
			canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
			title: vscode.l10n.t('Where should Margin create the new folder?'),
			openLabel: vscode.l10n.t('Choose location'),
			defaultUri: vscode.Uri.file(this.parent === this.defaultParent ? homedir() : this.parent)
		});
		if (selected?.[0]?.scheme !== 'file' || this.draft?.id !== id || this.creating) { return; }
		return this.parent = selected[0].fsPath;
	}

	async create(id: unknown, name: unknown, agent: Agent) {
		const draft = this.draft;
		if (this.creating || !draft || draft.id !== id || typeof name !== 'string') {
			return { error: vscode.l10n.t('Go back and confirm your project idea again.') };
		}
		this.creating = true;
		try {
			const { file, goal, next, style } = draft.plan;
			draft.path ??= await writeProject(this.parent, name, draft.plan);
			const pending: Handoff = { path: await realpath(draft.path), created: Date.now(), file, goal, next, style, agent };
			await this.context.globalState.update(waiting + pending.path, pending);
			await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(draft.path), { forceReuseWindow: true });
			return { created: true };
		} catch (error) {
			if (draft.path) { return { created: true, error: vscode.l10n.t('Your project was created. Try opening it again.') }; }
			if (error instanceof Error && !('code' in error)) { return { error: error.message }; }
			return { error: vscode.l10n.t('Margin can’t create a folder here. Choose another location and try again.') };
		} finally { this.creating = false; }
	}

	/** Consume only in the newly opened local folder, including after a trust reload. */
	async resume(start: (editor: vscode.TextEditor, goal: string, next: string, style: StartStyle, agent: Agent) => void): Promise<void> {
		const state = this.context.globalState;
		const keys = state.keys().filter(key => key.startsWith(waiting));
		if (!keys.length) { return; }
		for (const key of keys) {
			const pending = state.get<Handoff>(key);
			if (pending && Date.now() - pending.created > lifetime) { await state.update(key, undefined); }
		}
		const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
		if (folder?.scheme !== 'file' || vscode.workspace.workspaceFile) { return; }
		const path = await realpath(folder.fsPath).catch(() => undefined);
		if (!path) { return; }
		const pending = state.get<Handoff>(waiting + path);
		if (!pending || pending.path !== path || /[\\/]/.test(pending.file)) { return; }
		const editor = await vscode.window.showTextDocument(vscode.Uri.joinPath(folder, pending.file), { preview: false });
		const agent = pending.agent === 'claude' ? 'claude' : 'chatgpt';
		await this.context.workspaceState.update(agent === 'claude' ? 'goal.claude' : 'goal', pending.goal);
		await this.context.workspaceState.update('starter', { next: pending.next, style: pending.style, uri: editor.document.uri.toString() });
		await state.update(waiting + path, undefined);
		start(editor, pending.goal, pending.next, pending.style, agent);
	}
}
