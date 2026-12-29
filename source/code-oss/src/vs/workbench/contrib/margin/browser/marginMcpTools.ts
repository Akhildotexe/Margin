/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, clearNode } from '../../../../base/browser/dom.js';
import { CancellationTokenSource } from '../../../../base/common/cancellation.js';
import { Disposable, DisposableStore, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { IClipboardService } from '../../../../platform/clipboard/common/clipboardService.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { isContributionEnabled } from '../../chat/common/enablement.js';
import { IMcpServer, IMcpTool, McpConnectionState, McpToolVisibility } from '../../mcp/common/mcpTypes.js';
import { isRecord } from './marginMcpCatalog.js';
import { MarginMcpProject } from './marginMcpProject.js';

/** Manual calls only. The tutor cannot dispatch a tool, and only gets text the learner explicitly shares. */
export class MarginMcpTools extends Disposable {
	private readonly controls = this._register(new DisposableStore());
	private readonly body: HTMLElement;
	private readonly available = () => this.server.tools.get().filter(tool => tool.visibility & McpToolVisibility.Model);

	constructor(
		host: HTMLElement,
		private readonly project: MarginMcpProject,
		private readonly name: string,
		private readonly server: IMcpServer,
		selected: IMcpTool | undefined,
		private readonly goBack: (back?: () => void) => void,
		private readonly close: () => void,
		@IClipboardService private readonly clipboard: IClipboardService,
		@ICommandService private readonly commands: ICommandService,
	) {
		super();
		this.body = append(host, $('div.mm-tools'));
		if (selected && this.available().includes(selected)) { this.form(selected); }
		else { this.list(); }
	}

	private button(host: HTMLElement, label: string, run: () => void, className = 'mm-secondary'): HTMLButtonElement {
		const button = append(host, $<HTMLButtonElement>('button', { type: 'button' }));
		button.className = className;
		button.textContent = label;
		this.controls.add(addDisposableListener(button, 'click', run));
		return button;
	}

	private reset(title: string, back?: () => void): void {
		this.goBack(back);
		this.controls.clear();
		clearNode(this.body);
		append(this.body, $('h3')).textContent = title;
		this.body.parentElement?.scrollIntoView({ block: 'nearest' });
	}

	private list(): void {
		this.reset(localize('mcp.toolsTitle', "{0} tools", this.name));
		const search = append(this.body, $<HTMLInputElement>('input', { type: 'search', 'aria-label': localize('mcp.findTool', "Find a tool"), placeholder: localize('mcp.searchTools', "Search tools") }));
		const results = append(this.body, $('div.mm-tool-list'));
		const buttons = this.controls.add(new DisposableStore());
		const update = () => {
			buttons.clear();
			clearNode(results);
			for (const tool of this.available()) {
				const { name, description } = tool.definition;
				if (!(name + ' ' + (description ?? '')).toLowerCase().includes(search.value.toLowerCase())) { continue; }
				const button = append(results, $<HTMLButtonElement>('button.mm-tool', { type: 'button' }));
				const copy = append(button, $('span.mm-copy'));
				append(copy, $('strong')).textContent = name;
				append(copy, $('span')).textContent = description?.slice(0, 240) ?? '';
				append(button, $('span.codicon.codicon-chevron-right'));
				buttons.add(addDisposableListener(button, 'click', () => this.form(tool)));
			}
			if (!results.childElementCount) {
				append(results, $('p')).textContent = search.value ? localize('mcp.noToolResults', "No matching tools.") : localize('mcp.noTools', "This server has no available tools right now.");
			}
		};
		this.controls.add(addDisposableListener(search, 'input', update));
		this.controls.add(this.project.onChange(update));
		update();
		search.focus();
	}

	private form(tool: IMcpTool, previous = '', asJson = false): void {
		const { name, description, inputSchema } = tool.definition;
		this.reset(name, () => this.list());
		append(this.body, $('p')).textContent = description?.slice(0, 800) ?? '';
		const properties = inputSchema.properties ?? {};
		const keys = Object.keys(properties);
		const required = inputSchema.required ?? [];
		const fields = keys.length > 0 && keys.length <= 10 && required.every(key => Object.hasOwn(properties, key)) && keys.every(key => {
			const spec = properties[key];
			return isRecord(spec) && ['string', 'integer', 'number', 'boolean'].includes(String(spec.type)) &&
				(!spec.enum || (spec.type === 'string' && Array.isArray(spec.enum) && spec.enum.length <= 80 && spec.enum.every(item => typeof item === 'string')));
		});
		const values = previous ? JSON.parse(previous) as Record<string, unknown> : undefined;
		const simple = fields && !asJson && (!values || Object.keys(values).every(key => keys.includes(key)));
		const picker = fields ? append(this.body, $('div.mm-picker')) : undefined;
		const sample = Object.create(null) as Record<string, unknown>;
		const controls = new Map<string, HTMLInputElement | HTMLSelectElement>();
		const inputs = append(this.body, $('div.mm-fields'));
		for (const key of keys.slice(0, 80)) {
			const spec = properties[key];
			if (!isRecord(spec)) { continue; }
			const hint = typeof spec.description === 'string' ? spec.description.slice(0, 150) : '';
			if (required.includes(key)) { sample[key] = spec.type === 'boolean' ? false : spec.type === 'array' ? [] : spec.type === 'object' ? {} : spec.type === 'number' || spec.type === 'integer' ? 0 : ''; }
			if (fields) {
				const host = append(inputs, $('label.mm-field'));
				const title = append(host, $('span'));
				title.textContent = key;
				append(title, $('small')).textContent = required.includes(key) ? localize('mcp.required', "required") : localize('mcp.optionalArg', "optional");
				if (hint) { append(title, $('em')).textContent = hint; }
				const options = spec.type === 'boolean' ? ['true', 'false'] : Array.isArray(spec.enum) ? spec.enum : undefined;
				if (options) {
					const select = append(host, $<HTMLSelectElement>('select', { 'aria-label': key }));
					append(select, $('option', { value: '' })).textContent = localize('mcp.chooseArg', "Choose a value");
					for (const item of options) { append(select, $('option', { value: item })).textContent = item; }
					append(host, $('span.codicon.codicon-chevron-down', { 'aria-hidden': 'true' }));
					controls.set(key, select);
				} else {
					const input = append(host, $<HTMLInputElement>('input', { type: spec.type === 'string' ? 'text' : 'number', 'aria-label': key, autocomplete: 'off', placeholder: String(spec.type) }));
					if (spec.type === 'number') { input.step = 'any'; }
					input.spellcheck = false;
					controls.set(key, input);
				}
			} else {
				const line = append(inputs, $('p.mm-param'));
				append(line, $('strong')).textContent = key;
				append(line, $('span')).textContent = [typeof spec.type === 'string' ? spec.type : '', required.includes(key) ? localize('mcp.required', "required") : '', hint].filter(Boolean).join(' · ');
			}
		}
		const field = append(this.body, $('label.mm-field'));
		append(field, $('span')).textContent = localize('mcp.jsonValues', "Arguments (JSON)");
		const input = append(field, $<HTMLTextAreaElement>('textarea', { rows: 5 }));
		input.spellcheck = false;
		input.value = previous || JSON.stringify(sample, null, 2);
		const error = append(this.body, $('p.mm-error', { role: 'alert' }));
		this.controls.add(addDisposableListener(inputs, 'input', () => error.textContent = ''));
		this.controls.add(addDisposableListener(input, 'input', () => error.textContent = ''));
		const populate = (params?: Record<string, unknown>) => {
			for (const [key, control] of controls) { control.value = params && Object.hasOwn(params, key) ? String(params[key]) : ''; }
		};
		populate(values);
		const readForm = (validate: boolean) => {
			const params = Object.create(null) as Record<string, unknown>;
			for (const [key, control] of controls) {
				const type = (properties[key] as { type: string }).type;
				const missing = !control.value && required.includes(key);
				if (control.validity.badInput || (validate && (missing || !control.validity.valid))) {
					error.textContent = localize('mcp.invalidArg', "Enter a valid value for {0}.", key);
					control.focus();
					return;
				}
				if (control.value) { params[key] = type === 'boolean' ? control.value === 'true' : type === 'string' ? control.value : Number(control.value); }
			}
			return params;
		};
		const readJson = (validate: boolean) => {
			let params: unknown;
			try { params = JSON.parse(input.value); } catch { /* Explain the expected shape below. */ }
			if (!isRecord(params) || (validate && required.some(key => !Object.hasOwn(params, key)))) {
				error.textContent = localize('mcp.toolInput', "Enter a JSON object with the required arguments.");
				input.focus();
				return;
			}
			return params;
		};
		if (picker) {
			const show = (useForm: boolean) => {
				error.textContent = '';
				field.hidden = useForm;
				inputs.hidden = !useForm;
				form.setAttribute('aria-pressed', String(useForm));
				json.setAttribute('aria-pressed', String(!useForm));
			};
			const form = this.button(picker, localize('mcp.fields', "Fields"), () => {
				if (field.hidden) { return; }
				const args = readJson(false);
				if (!args) { return; }
				for (const [key, value] of Object.entries(args)) {
					const prop = properties[key];
					if (!Object.hasOwn(properties, key) || !isRecord(prop) || (prop.type === 'integer' ? !Number.isInteger(value) : typeof value !== prop.type) ||
						(Array.isArray(prop.enum) && !prop.enum.includes(value)) || value === '') {
						error.textContent = localize('mcp.useJson', "Keep using JSON for this value of {0}.", key);
						return;
					}
				}
				populate(args);
				show(true);
			}, '');
			const json = this.button(picker, 'JSON', () => {
				if (!field.hidden) { return; }
				const args = readForm(false);
				if (!args) { return; }
				input.value = JSON.stringify(args, null, 2);
				show(false);
			}, '');
			show(simple);
		}
		const actions = append(this.body, $('div.mm-actions'));
		this.button(actions, localize('mcp.backTools', "All tools"), () => this.list());
		this.button(actions, localize('mcp.previewTool', "Review call"), () => {
			const params = field.hidden ? readForm(true) : readJson(true);
			if (params) { this.review(tool, params, !field.hidden); }
		}, 'mm-primary');
		if (simple) { controls.values().next().value?.focus(); } else { input.focus(); }
	}

	private review(tool: IMcpTool, params: Record<string, unknown>, asJson: boolean): void {
		const text = JSON.stringify(params, null, 2);
		const back = () => this.form(tool, text, asJson);
		this.reset(localize('mcp.reviewTool', "Run {0}?", tool.definition.name), back);
		append(this.body, $('p')).textContent = localize('mcp.reviewToolDescription', "These arguments will go to {0}. This tool may change data with your account or local permissions.", this.name);
		append(this.body, $('pre.mm-preview')).textContent = text;
		const actions = append(this.body, $('div.mm-actions'));
		this.button(actions, localize('mcp.editArgs', "Edit arguments"), back);
		this.button(actions, localize('mcp.runOnce', "Run once"), () => this.run(tool, params), 'mm-primary').focus();
	}

	private async run(tool: IMcpTool, params: Record<string, unknown>): Promise<void> {
		this.reset(tool.definition.name, () => this.list());
		const status = append(this.body, $('p', { role: 'status' }));
		if (this.project.restriction || this.project.server(this.name) !== this.server || !isContributionEnabled(this.server.enablement.get()) ||
			this.server.connectionState.get().state !== McpConnectionState.Kind.Running || !this.available().includes(tool)) {
			status.textContent = localize('mcp.disconnect', "The connection or tool has changed. Open the server again.");
			return;
		}
		const source = new CancellationTokenSource();
		const token = source.token;
		this.controls.add(toDisposable(() => source.dispose(true)));
		status.textContent = localize('mcp.sending', "Waiting for {0}…", this.name);
		const cancel = this.button(this.body, localize('mcp.cancelCall', "Cancel call"), () => this.list());
		try {
			const result = await tool.call(params, undefined, token);
			if (token.isCancellationRequested) { return; }
			const text = result.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n') || (result.structuredContent ? JSON.stringify(result.structuredContent, null, 2) : '');
			status.textContent = result.isError ? localize('mcp.toolReported', "The server reported an error.") : !text ? localize('mcp.noText', "Call finished without a text result.") :
				text.length > 16000 ? localize('mcp.truncated', "Showing the first 16,000 characters.") : localize('mcp.result', "Result from {0}", this.name);
			const preview = text.slice(0, 16000);
			if (preview) { append(this.body, $('pre.mm-preview')).textContent = preview; }
			const actions = append(this.body, $('div.mm-actions'));
			this.button(actions, localize('mcp.resultsBack', "All tools"), () => this.list());
			if (preview) {
				const copy = this.button(actions, localize('mcp.copy', "Copy"), async () => {
					await this.clipboard.writeText(preview);
					copy.textContent = localize('mcp.copied', "Copied");
				});
				if (!result.isError) {
					this.button(actions, localize('mcp.attach', "Attach to Tutor…"), () => {
						clearNode(actions);
						status.textContent = localize('mcp.share', "This text will be saved in this workspace and sent with future tutor requests until you remove it. Check for private details first.");
						this.button(actions, localize('mcp.decline', "Cancel"), () => this.list());
						const attach = this.button(actions, localize('mcp.shareConfirm', "Attach reference"), async () => {
							attach.disabled = true;
							if (await this.commands.executeCommand<boolean>('margin.attachServerResult', this.name, tool.definition.name, preview)) { this.close(); }
							else { status.textContent = localize('mcp.full', "Remove an existing reference in Tutor first."); attach.disabled = false; }
						}, 'mm-primary');
					}, 'mm-primary');
				}
			}
		} catch {
			if (!token.isCancellationRequested) { status.textContent = localize('mcp.callFailed', "Call failed. Check the server output before trying again."); }
		} finally { cancel.remove(); }
	}
}
