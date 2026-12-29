import { useEffect, useRef } from 'react';
import { basicSetup } from 'codemirror';
import { EditorView, keymap, Decoration } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { python } from '@codemirror/lang-python';
import { indentWithTab } from '@codemirror/commands';
import { indentUnit, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { setDiagnostics } from '@codemirror/lint';
import { tags } from '@lezer/highlight';
const colors = HighlightStyle.define([
  { tag: tags.keyword, color: '#c4a8e0' }, { tag: tags.string, color: '#c7d99e' },
  { tag: tags.comment, color: '#77817c', fontStyle: 'italic' }, { tag: tags.number, color: '#e6b985' },
  { tag: tags.function(tags.variableName), color: '#e3ce93' }, { tag: tags.variableName, color: '#d5dce0' },
  { tag: tags.operator, color: '#a9bdc8' }, { tag: tags.punctuation, color: '#aab6bc' },
  { tag: tags.special(tags.variableName), color: '#8fc6d1' },
]);
export default function Editor({ value, filename, onChange, diagnostics, onCursor, editorRef, fontSize = 14, onRun }) {
  const host = useRef();
  const view = useRef();
  const cb = useRef({ onChange, onCursor, onRun });
  cb.current = { onChange, onCursor, onRun };
  const theme = useRef(new Compartment());
  const makeTheme = size => EditorView.theme({
    '&': { height: '100%', color: '#d5dce0', backgroundColor: '#171a1c', fontSize: size + 'px' },
    '.cm-content': { fontFamily: '"SFMono-Regular", Consolas, "Liberation Mono", monospace', padding: '22px 0', caretColor: '#c3dfa8' },
    '.cm-line': { padding: '0 25px 0 12px', lineHeight: '1.95' },
    '.cm-gutters': { backgroundColor: '#171a1c', color: '#64706c', border: 'none', paddingLeft: '17px' },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '22px', paddingRight: '12px', lineHeight: '1.95' },
    '.cm-activeLine': { background: '#ffffff04' }, '.cm-activeLineGutter': { background: 'transparent', color: '#c1cdc5' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: '#45553e !important' },
    '.cm-cursor': { borderLeftColor: '#c3dfa8' }, '.cm-scroller': { overflow: 'auto' },
    '.cm-tooltip': { background: '#262c2b', border: '1px solid #3b4741', color: '#dce4de' },
    '.cm-panels': { background: '#232926', color: '#dce4de' }, '.cm-search input': { background: '#171a1c', color: '#dce4de' },
    '.cm-foldGutter': { width: '10px' }, '.cm-tooltip-autocomplete ul li[aria-selected]': { background: '#394b37', color: '#ebf0e7' },
  }, { dark: true });
  useEffect(() => {
    const instance = new EditorView({ parent: host.current, state: EditorState.create({ doc: value, extensions: [basicSetup, filename.endsWith('.py') ? python() : [], indentUnit.of('    '), syntaxHighlighting(colors), theme.current.of(makeTheme(fontSize)), keymap.of([{ key: 'Mod-Enter', run: () => { cb.current.onRun(); return true; } }, indentWithTab]), EditorView.contentAttributes.of({ 'aria-label': `Code editor for ${filename}` }), EditorView.updateListener.of(update => {
      if (update.docChanged) cb.current.onChange(update.state.doc.toString());
      if (update.selectionSet || update.docChanged) { const pos = update.state.selection.main.head; const line = update.state.doc.lineAt(pos); cb.current.onCursor({ line: line.number, column: pos - line.from + 1 }); }
    })] }) });
    view.current = instance;
    editorRef.current = instance;
    return () => { instance.destroy(); editorRef.current = null; };
  }, [filename]);
  useEffect(() => { const v = view.current; if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } }); }, [value]);
  useEffect(() => { const v = view.current; if (!v) return; v.dispatch(setDiagnostics(v.state, filename.endsWith('.py') ? (diagnostics || []).map(d => { const line = v.state.doc.line(Math.max(1, Math.min(d.line, v.state.doc.lines))); return { from: line.from, to: line.to, severity: d.severity, message: `${d.title}: ${d.message}` }; }) : [])); }, [diagnostics, filename]);
  useEffect(() => { view.current?.dispatch({ effects: theme.current.reconfigure(makeTheme(fontSize)) }); }, [fontSize]);
  return <div className="code-editor" ref={host}/>;
}
