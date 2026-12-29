/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** Small, validated protocol for advice. It deliberately contains no edit or shell command. */
export interface GuideStep {
	title: string;
	explanation: string;
	action: string;
	/** The exact code to type for this step; shown beside the line, never inserted by the tutor. */
	code: string;
	target: 'code' | 'ui' | 'explorer' | 'search' | 'sourceControl' | 'debug' | 'extensions' | 'terminal' | 'problems' | 'output' | 'debugConsole' | 'manage' | 'accounts' | 'commandCenter' | 'quickInput' | 'settingsSearch' | 'editorTabs' | 'statusBar';
	/** For target "ui": the control's exact visible name or tooltip. */
	label?: string;
	line: number;
	endLine: number;
	quote: string;
	check: 'edit' | 'run' | 'click';
	hint?: string;
}
export interface GuideResult { title: string; steps: GuideStep[]; completed: boolean; reason: string }
const targetNames = new Set(['code', 'ui', 'explorer', 'search', 'sourceControl', 'debug', 'extensions', 'terminal', 'problems', 'output', 'debugConsole', 'manage', 'accounts', 'commandCenter', 'quickInput', 'settingsSearch', 'editorTabs', 'statusBar']);

/** Parses model output as data and clamps every field before it reaches the workbench. */
export function parseGuidance(text: string): GuideResult {
	const clean = text.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
	const data = JSON.parse(clean) as Record<string, unknown>;
	if (!data || typeof data !== 'object' || Array.isArray(data)) { throw new Error('Invalid guidance response.'); }
	const string = (value: unknown, maximum: number) => typeof value === 'string' ? value.slice(0, maximum) : '';
	const candidates = Array.isArray(data.steps) ? data.steps : [];
	const steps = candidates.slice(0, 6).map((item: Record<string, unknown>): GuideStep => {
		if (!item || typeof item !== 'object' || !targetNames.has(String(item.target)) || typeof item.title !== 'string' || typeof item.explanation !== 'string' || typeof item.action !== 'string') { throw new Error('The tutor returned an incomplete step.'); }
		return {
			title: string(item.title, 120), explanation: string(item.explanation, 1600), action: string(item.action, 500),
			code: codeText(item.code), target: item.target as GuideStep['target'], line: Number.isInteger(item.line) ? Number(item.line) : 0,
			endLine: Number.isInteger(item.endLine) ? Number(item.endLine) : Number(item.line) || 0,
			quote: string(item.quote, 300), check: item.check === 'run' ? 'run' : item.target !== 'code' ? 'click' : 'edit', hint: string(item.hint, 1000),
			label: string(item.label, 80).trim()
		};
	});
	return { title: string(data.title, 160), steps, completed: data.completed === true, reason: string(data.reason, 1200) };
}

/** Code is plain text for the learner to type: fences are stripped, size is bounded, and it is never executed. */
export function codeText(value: unknown): string {
	if (typeof value !== 'string') { return ''; }
	return value.replace(/^\s*```[^\n]*\n?/, '').replace(/\n?```\s*$/, '').replace(/\s+$/, '').split('\n').slice(0, 6).join('\n').slice(0, 400);
}

/** A quote must match the claimed line or one unique line; ambiguous anchors are never guessed. */
export function anchorStep(step: GuideStep, text: string): GuideStep | undefined {
	if (step.target !== 'code') { return step; }
	const lines = text.split(/\r?\n/);
	const quote = step.quote.trim();
	if (!quote) { return undefined; }
	if (step.line > 0 && step.line <= lines.length && lines[step.line - 1].includes(quote)) {
		return { ...step, endLine: Math.max(step.line, Math.min(step.endLine || step.line, step.line + 8, lines.length)) };
	}
	const matches = lines.flatMap((line, index) => line.includes(quote) ? [index + 1] : []);
	return matches.length === 1 ? { ...step, line: matches[0], endLine: matches[0] } : undefined;
}

/** Used only for user-initiated compiler tasks; the model cannot supply this command. */
export function quoteShell(value: string): string { return "'" + value.replace(/'/g, "'\\''") + "'"; }
