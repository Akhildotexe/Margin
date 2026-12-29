// A stand-in editor for trying the companion's look and motion without a Code-OSS build.
// It drives the real MarginPointer, MarginNote and placement code from the workbench.
import { MarginPointer } from '../../../code-oss/src/vs/workbench/contrib/margin/browser/marginPointer.js';
import { MarginMark, MarginMarks, MarkBox } from '../../../code-oss/src/vs/workbench/contrib/margin/browser/marginMarks.js';
import { MarginNote, MarginTyping } from '../../../code-oss/src/vs/workbench/contrib/margin/browser/marginNote.js';
import { placeHint, pointAtLine, PopupRect, Point } from '../../../code-oss/src/vs/workbench/contrib/margin/browser/marginPlacement.js';
import '../../../code-oss/src/vs/workbench/contrib/margin/browser/margin.css';

type Note = NonNullable<MarginTyping['note']>;
const nothing = { dispose() { } };
const params = new URLSearchParams(location.search);
const accessibility: any = {
	isMotionReduced: () => params.has('reduced'), isTransparencyReduced: () => false,
	onDidChangeReducedMotion: () => nothing, onDidChangeReducedTransparency: () => nothing,
};
const hover: any = { setupDelayedHover: () => nothing };
const commands: any = { executeCommand: async (id: string) => { if (id === 'margin.dismissNote') { show(undefined); } } };

const source = [
	'# Apply a discount to orders of $40 or more.',
	'prices = [12, 18, 15]',
	'total = sum(prices)',
	'',
	'',
	'',
	'for price in prices:',
	'    print(price)',
	'',
	'print("Total:", totl)',
];
const editor = document.querySelector<HTMLElement>('.editor')!;
const lines = document.querySelector<HTMLElement>('.lines')!;
const rows: HTMLElement[] = source.map((text, index) => {
	const row = document.createElement('div'); row.className = 'line';
	const number = document.createElement('span'); number.className = 'number'; number.textContent = String(index + 1);
	const code = document.createElement('span'); code.className = 'code'; code.textContent = text;
	row.append(number, code); lines.append(row);
	return code;
});
const caret = document.createElement('span'); caret.className = 'caret';

const pointer = new MarginPointer(accessibility);
let current: Note | undefined;
let size: { width: number; height: number } | undefined;
const note = new MarginNote(commands, hover, () => { }, accessibility, () => { size = undefined; layout(); });
const marks = new MarginMarks(accessibility);
editor.append(marks.root, note.root, pointer.root);

/** The mock editor measures real glyphs, the way the workbench asks Monaco for a column's position. */
function markBox(mark: MarginMark): MarkBox | undefined {
	const code = rows[mark.line - 1], node = code.firstChild;
	if (!node) { return; }
	const length = node.textContent!.length;
	const start = Math.min(mark.startColumn - 1, length);
	const end = mark.kind === 'insert' ? start : Math.min((mark.endColumn ?? length + 1) - 1, length);
	const range = document.createRange();
	range.setStart(node, mark.kind === 'insert' ? Math.max(0, start - 1) : start); range.setEnd(node, mark.kind === 'insert' ? Math.max(1, start) : end);
	const text = range.getBoundingClientRect(), area = editor.getBoundingClientRect(), row = code.parentElement!.getBoundingClientRect();
	const insert = mark.kind === 'insert';
	return { key: mark.id ?? `${mark.kind}:${mark.line}:${start}:${end}`, kind: mark.kind, label: mark.label, x: (insert ? (start ? text.right : text.left) : text.left) - area.left, y: row.top - area.top, width: insert ? 0 : text.width, height: row.height };
}

function bounds(): PopupRect { return { x: 64, y: 4, width: editor.clientWidth - 76, height: editor.clientHeight - 8 }; }
function lineRect(line: number): PopupRect {
	const code = rows[line - 1];
	const area = editor.getBoundingClientRect();
	const range = document.createRange(); range.selectNodeContents(code);
	const text = range.getBoundingClientRect();
	const row = code.parentElement!.getBoundingClientRect();
	return { x: 64, y: row.top - area.top, width: Math.max(0, text.right - area.left - 64), height: row.height };
}
function nearby(line: number): PopupRect[] {
	return source.map((text, index) => index + 1 !== line && rows[index].textContent ? lineRect(index + 1) : undefined).filter((rect): rect is PopupRect => !!rect);
}
function layout(snap = false): void {
	if (!current) { return; }
	const area = bounds();
	const line = lineRect(current.line);
	note.root.hidden = false;
	size ??= note.measure(area.width, area.height - 4);
	const rect = placeHint(area, size.width, size.height, line, nearby(current.line));
	const tip = pointAtLine(area, line);
	let arrival = 0;
	if (tip) { arrival = pointer.move(tip, current.kind === 'tip' ? 'teach' : current.kind, snap); } else { pointer.hide(); }
	note.place(rect, tip, snap, arrival);
	marks.place((current.marks ?? []).map(markBox).filter((box): box is MarkBox => !!box), snap, arrival);
}
function show(next: Note | undefined): void {
	current = next; size = undefined;
	if (next) { note.render(next, rows[next.line - 1].textContent!.trim()); layout(); }
	else { note.hide(true); marks.clear(); followLine(caretLine); }
}
let caretLine = 5;
function followLine(line: number): void {
	const tip = pointAtLine(bounds(), lineRect(line));
	if (tip) { pointer.move({ x: tip.x + 8, y: tip.y }, 'follow'); rest(); }
}
let idle = 0;
function rest(): void { clearTimeout(idle); idle = window.setTimeout(() => pointer.rest(), 1800); }
function follow(point: Point): void { pointer.move(point, 'follow'); rest(); }

editor.addEventListener('mousemove', event => {
	if (current) { return; }
	const area = editor.getBoundingClientRect();
	const x = event.clientX - area.left, y = event.clientY - area.top;
	const inside = bounds();
	follow({ x: x + 46 < inside.x + inside.width ? x + 18 : x - 34, y: y + 42 < inside.y + inside.height ? y + 16 : y - 32 });
});
editor.addEventListener('mouseleave', () => { if (!current) { pointer.hide(true); } });

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function type(line: number, text: string, delay = 55): Promise<void> {
	caretLine = line;
	const code = rows[line - 1];
	code.after(caret);
	for (const character of text) {
		code.textContent += character;
		if (!current) { followLine(line); }
		await wait(delay);
	}
}
const tip: Note = { kind: 'tip', line: 5, message: 'Add a colon to start the block.', example: 'if total >= 40:', marks: [{ kind: 'keep', line: 5, startColumn: 1, endColumn: 15 }, { kind: 'insert', line: 5, startColumn: 15, label: 'Type : here' }], detail: 'In Python, a colon introduces a block. Indent the lines that belong to it.' };
const cleared: Note = { kind: 'cleared', line: 5, message: 'Colon added. The block can start on the next line.' };
const problem: Note = { kind: 'problem', line: 10, message: '"totl" is not defined. Did you mean "total"?', example: 'print("Total:", total)', source: 'basedpyright', marks: [{ kind: 'keep', line: 10, startColumn: 1, endColumn: 16 }, { kind: 'replace', line: 10, startColumn: 17, endColumn: 21 }] };
const loop: Note = { kind: 'tip', line: 7, message: 'This loop runs once for each price, so price is 12, then 18, then 15.', detail: 'A for loop takes the next item from the list on every pass and stops when the list runs out.' };

let playing = 0;
async function play(): Promise<void> {
	const run = ++playing;
	const alive = () => run === playing;
	show(undefined); pointer.setBusy(false);
	rows[4].textContent = ''; caretLine = 5;
	await wait(500); if (!alive()) { return; }
	await type(5, 'if total >= 40'); if (!alive()) { return; }
	await wait(240); if (!alive()) { return; }
	show(tip);
	await wait(2600); if (!alive()) { return; }
	rows[4].textContent += ':';
	show(cleared);
	await wait(2000); if (!alive()) { return; }
	show(undefined);
	await wait(900); if (!alive()) { return; }
	show(loop);
	await wait(2800); if (!alive()) { return; }
	show(problem);
	await wait(3000); if (!alive()) { return; }
	show(undefined);
}
const actions: Record<string, () => void> = {
	play: () => void play(),
	tip: () => { playing++; rows[4].textContent = 'if total >= 40'; show(tip); },
	loop: () => { playing++; show(loop); },
	problem: () => { playing++; show(problem); },
	cleared: () => { playing++; rows[4].textContent = 'if total >= 40:'; show(cleared); },
	busy: () => { pointer.root.classList.contains('busy') ? pointer.setBusy(false) : pointer.setBusy(true); },
	dismiss: () => { playing++; show(undefined); },
};
for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-action]')) {
	button.addEventListener('click', () => actions[button.dataset.action!]());
}
new ResizeObserver(() => { size = undefined; layout(true); }).observe(editor);
Object.assign(window, { marginPreview: { actions, pointer, note, follow, show, notes: { tip, cleared, problem, loop } } });
rows[4].after(caret);
if (!params.has('still')) { void play(); }
