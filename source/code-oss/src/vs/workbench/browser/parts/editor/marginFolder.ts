/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, clearNode, getWindow } from '../../../../base/browser/dom.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Disposable, DisposableStore, toDisposable } from '../../../../base/common/lifecycle.js';
import { URI } from '../../../../base/common/uri.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { INotificationService } from '../../../../platform/notification/common/notification.js';
import { IQuickInputService } from '../../../../platform/quickinput/common/quickInput.js';
import { IWorkspaceContextService } from '../../../../platform/workspace/common/workspace.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import './media/marginFolder.css';

const isEntry = /^(readme(\.[^.]+)?|(?:main|index|app|start)\.[^.]+)$/i;
const isText = /\.(?:py|ts|js|mts|mjs|jsx|tsx|css|html?|md|txt|swift|java|rs|c|h|cpp|go|rb|sh|json|toml|vue|svelte)$/i;

/** A real folder remains useful with no open tabs, including in Restricted Mode. */
export class MarginFolder extends Disposable {
	private readonly root = $('section.margin-folder');
	private readonly list = $('div.mf-list');
	private readonly name = $('h2');
	private readonly message = $('p.mf-message', { role: 'status' });
	private readonly retry = $<HTMLButtonElement>('button.mf-retry', { type: 'button' });
	private readonly links = this._register(new DisposableStore());
	private readonly reload = this._register(new RunOnceScheduler(() => void this.read(), 250));
	private generation = 0;

	constructor(
		private readonly host: HTMLElement, private readonly group: number,
		@IWorkspaceContextService private readonly workspace: IWorkspaceContextService,
		@IFileService private readonly files: IFileService,
		@ICommandService private readonly commands: ICommandService,
		@IQuickInputService private readonly input: IQuickInputService,
		@INotificationService private readonly notifications: INotificationService,
		@IInstantiationService private readonly factory: IInstantiationService
	) {
		super();
		const body = append(this.root, $('div.mf-inner'));
		append(body, $('span.mf-mark.codicon.codicon-folder-opened', { 'aria-hidden': 'true' }));
		append(body, this.name);
		append(body, this.message);
		const actions = append(body, $('div.mf-actions'));
		this.button(actions, 'new-file', localize('mf.create', "New file"), () => this.create()).classList.add('mf-primary');
		this.button(actions, 'search', localize('mf.find', "Find a file"), () => this.commands.executeCommand('workbench.action.quickOpen'));
		this.retry.textContent = localize('mf.retry', "Retry");
		this.retry.hidden = true;
		this._register(addDisposableListener(this.retry, 'click', () => void this.read()));
		append(actions, this.retry);
		append(body, this.list);
		this.button(body, 'folder-opened', localize('mf.switch', "Open another folder"), () => this.commands.executeCommand('workbench.action.files.openFolder')).classList.add('mf-switch');
		append(host, this.root);
		const sync = () => {
			const folders = this.workspace.getWorkspace().folders;
			this.generation++;
			this.root.hidden = !folders.length;
			this.host.classList.toggle('has-margin-folder', !!folders.length);
			this.links.clear();
			clearNode(this.list);
			if (!folders.length) { return; }
			this.name.textContent = folders.length === 1 ? folders[0].name : localize('mf.workspace', "Your workspace");
			this.name.title = folders.map(f => f.uri.fsPath).join('\n');
			this.message.textContent = localize('mf.ready', "Choose a file to start, or create a new one.");
			if (this.root.getClientRects().length) { this.reload.schedule(0); }
		};
		sync();
		this._register(this.workspace.onDidChangeWorkspaceFolders(sync));
		this._register(this.files.onDidFilesChange(e => {
			if (!this.root.hidden && this.root.getClientRects().length && this.workspace.getWorkspace().folders.some(f => e.affects(f.uri))) { this.reload.schedule(); }
		}));
		// A group can be hidden for hours while a file is open. Read just the directory when revealed.
		const observer = new (getWindow(host).IntersectionObserver)(entries => {
			if (entries.some(e => e.isIntersecting)) { this.reload.schedule(0); }
		});
		observer.observe(this.root);
		this._register(toDisposable(() => { this.generation++; observer.disconnect(); this.root.remove(); }));
	}

	private button(parent: HTMLElement, icon: string, label: string, action: () => Promise<unknown>, store?: DisposableStore): HTMLButtonElement {
		const button = append(parent, $<HTMLButtonElement>('button', { type: 'button' }));
		append(button, $('span.codicon.codicon-' + icon, { 'aria-hidden': 'true' }));
		append(button, $('span.mf-label')).textContent = label;
		const listener = addDisposableListener(button, 'click', e => {
			e.stopPropagation();
			void action().catch(error => this.notifications.error(error));
		});
		if (store) { store.add(listener); } else { this._register(listener); }
		return button;
	}

	private async read(): Promise<void> {
		const folders = this.workspace.getWorkspace().folders;
		if (!folders.length || this.root.hidden) { return; }
		const current = ++this.generation;
		const results = await Promise.allSettled(folders.slice(0, 5).map(folder => this.files.resolve(folder.uri, { resolveMetadata: false })));
		if (current !== this.generation) { return; }
		const failed = results.some(r => r.status === 'rejected');
		const items = results.flatMap((result, i) => result.status === 'fulfilled' ? (result.value.children ?? []).map(file => ({ file, folder: folders[i].name })) : []);
		const visible = items.filter(({ file }) => !file.name.startsWith('.'));
		const entries = visible.filter(({ file }) => file.isFile && !file.isSymbolicLink && (isEntry.test(file.name) || isText.test(file.name)))
			.sort((a, b) => Number(isEntry.test(b.file.name)) - Number(isEntry.test(a.file.name)) || a.file.name.localeCompare(b.file.name)).slice(0, 5);
		this.retry.hidden = !failed;
		this.message.textContent = failed ? localize('mf.error', "Can’t read a folder. Check its location and permissions, then retry.")
			: !visible.length ? localize('mf.empty', "No visible files yet. Create your first file here.")
			: entries.length ? localize('mf.ready', "Choose a file to start, or create a new one.")
			: localize('mf.nested', "Search the project or browse its folders in Files.");
		const previous = this.list.contains(this.root.ownerDocument.activeElement) ? this.root.ownerDocument.activeElement?.getAttribute('title') : undefined;
		this.links.clear();
		clearNode(this.list);
		for (const { file, folder } of entries) {
			const label = folders.length > 1 ? folder + ' / ' + file.name : file.name;
			const link = this.button(this.list, /\.md$/i.test(file.name) ? 'book' : 'file-code', label, () => this.open(file.resource), this.links);
			link.title = file.resource.fsPath;
			append(link, $('span.codicon.codicon-chevron-right', { 'aria-hidden': 'true' }));
			if (link.title === previous) { link.focus({ preventScroll: true }); }
		}
	}

	private open(resource: URI) {
		return this.factory.invokeFunction(accessor => accessor.get(IEditorService).openEditor({ resource, options: { pinned: true } }, this.group));
	}

	private async create(): Promise<void> {
		const folders = this.workspace.getWorkspace().folders;
		const folder = folders.length === 1 ? folders[0] : (await this.input.pick(folders.map(f => ({ label: f.name, description: f.uri.fsPath, folder: f })), {
			placeHolder: localize('mf.which', "Choose the folder for this file")
		}))?.folder;
		if (!folder) { return; }
		const value = await this.input.input({
			title: localize('mf.filename', "New file in {0}", folder.name),
			placeHolder: localize('mf.example', "File name, for example main.py"),
			validateInput: async input => {
				const name = input.trim();
				if (!name || name === '.' || name === '..' || /[\\/:\x00-\x1f\x7f]/.test(name)) {
					return localize('mf.invalid', "Enter a file name without a slash or colon.");
				}
				return (await this.files.exists(URI.joinPath(folder.uri, name))) ? localize('mf.exists', "That name is taken. Choose a different file name.") : undefined;
			}
		});
		if (!value || !this.workspace.getWorkspaceFolder(folder.uri)) { return; }
		const resource = URI.joinPath(folder.uri, value.trim());
		await this.files.createFile(resource, undefined, { overwrite: false });
		await this.open(resource);
	}
}
