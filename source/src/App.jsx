import { useEffect, useId, useRef, useState } from 'react';
import { Files, Search, BookOpen, Settings, PanelRightClose, PanelRightOpen, ChevronDown, ChevronRight, Plus, ArrowUp, ArrowUpRight, ArrowRight, Play, Square, X, FileText, FileCode2, FolderOpen, Terminal, CircleHelp, Check, Circle, Lightbulb, Sparkles, Code2, CheckCheck, Clock3, Download, Upload, RotateCcw, MoreHorizontal, Keyboard, CircleAlert, TriangleAlert, PanelBottomClose, PanelBottomOpen, Pause, SlidersHorizontal, ExternalLink } from 'lucide-react';
import Editor from './Editor.jsx';
import { PythonRuntime } from './runtime.js';
import { DEFAULT_ASSIGNMENT, STARTER, EXAMPLE, guidance, localReply } from './tutor.js';

function Logo({ small = false }) { return <span className={'logo ' + (small ? 'small' : '')}><svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M6 24V8h5l5 8 5-8h5v16h-5v-8l-5 8-5-8v8H6Z" fill="currentColor"/></svg></span>; }
function IconButton({ icon: Icon, label, onClick, className = '', ...rest }) { return <button className={'icon-button ' + className} title={label} aria-label={label} onClick={onClick} {...rest}><Icon size={17}/></button>; }
function TextContent({ text }) { return <div className="message-text">{text.split(/(```[\s\S]*?```)/g).map((part, i) => part.startsWith('```') ? <pre key={i}>{part.replace(/^```\w*\n?/, '').replace(/```$/, '')}</pre> : <span key={i}>{part}</span>)}</div>; }
function Modal({ title, subtitle, children, onClose, wide = false }) {
  const ref = useRef();
  const titleId = useId();
  useEffect(() => { const previous = document.activeElement; ref.current.showModal(); return () => previous?.focus(); }, []);
  return <dialog ref={ref} aria-labelledby={titleId} className={'modal ' + (wide ? 'wide' : '')} onCancel={onClose} onClick={e => { if (e.target === ref.current) onClose(); }}><div className="modal-heading"><div><h2 id={titleId}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><IconButton icon={X} label="Close dialog" onClick={onClose}/></div>{children}</dialog>;
}
const emptyAnalysis = { diagnostics: [], checks: [false, false, false, false] };
const initialMessages = [{ role: 'assistant', content: 'I’ve read your assignment. We’ll work through it together, one small step at a time. You write the code; I’ll help you understand the why.' }];
export default function App() {
  const [files, setFiles] = useState({ 'main.py': STARTER, 'ch08_textFile.txt': '' });
  const [active, setActive] = useState('main.py');
  const [openTabs, setOpenTabs] = useState(['main.py', 'ch08_textFile.txt']);
  const [assignment, setAssignment] = useState(DEFAULT_ASSIGNMENT);
  const [loaded, setLoaded] = useState(false);
  const [messages, setMessages] = useState(initialMessages);
  const [runtimeState, setRuntimeState] = useState('loading');
  const [analysis, setAnalysis] = useState(emptyAnalysis);
  const [analysisCode, setAnalysisCode] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [running, setRunning] = useState(false);
  const [logs, setLogs] = useState([]);
  const [runCount, setRunCount] = useState(0);
  const [consoleTab, setConsoleTab] = useState('Terminal');
  const [showTerminal, setShowTerminal] = useState(true);
  const [showTutor, setShowTutor] = useState(() => window.innerWidth > 680);
  const [sidebar, setSidebar] = useState('files');
  const [live, setLive] = useState(true);
  const [hint, setHint] = useState(0);
  const [question, setQuestion] = useState('');
  const [thinking, setThinking] = useState(false);
  const [observation, setObservation] = useState(null);
  const lastObservation = useRef(0);
  const [ai, setAi] = useState(false);
  const [modal, setModal] = useState(null);
  const [draftAssignment, setDraftAssignment] = useState('');
  const [fileName, setFileName] = useState('');
  const [search, setSearch] = useState('');
  const [commandQuery, setCommandQuery] = useState('');
  const [toast, setToast] = useState('');
  const [fontSize, setFontSize] = useState(14);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [key, setKey] = useState('');
  const [model, setModel] = useState('gpt-4.1-mini');
  const [saveStatus, setSaveStatus] = useState('Saved locally');
  const [leftWidth, setLeftWidth] = useState(222);
  const [rightWidth, setRightWidth] = useState(358);
  const [bottomHeight, setBottomHeight] = useState(192);
  const runtime = useRef();
  const editor = useRef();
  const fileInput = useRef();
  const chatBottom = useRef();
  const runRef = useRef();
  const importRef = useRef();
  const saveRef = useRef();
  const analyzedSource = useRef('');
  const isLab = assignment === DEFAULT_ASSIGNMENT;
  const codeName = active.endsWith('.py') ? active : Object.keys(files).find(n => n.endsWith('.py'));
  const code = files[codeName] || '';
  const isFresh = analysisCode === code;
  const currentAnalysis = isFresh ? analysis : emptyAnalysis;
  const coach = guidance(currentAnalysis, isLab);
  const diagnostics = currentAnalysis.diagnostics;
  const completed = currentAnalysis.checks.filter(Boolean).length;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let saved;
      try { saved = window.margin ? await window.margin.loadWorkspace() : JSON.parse(localStorage.getItem('margin-workspace')); } catch {}
      const story = await fetch('/ch08_textFile.txt').then(r => { if (!r.ok) throw new Error('Story file could not be loaded.'); return r.text(); }).catch(e => { setToast(e.message); return ''; });
      if (cancelled) return;
      if (saved?.files && Object.keys(saved.files).length && Object.entries(saved.files).every(([n, v]) => /^[^/\\]+\.(py|txt|md)$/.test(n) && typeof v === 'string')) {
        setFiles(saved.files); setActive(saved.active in saved.files ? saved.active : Object.keys(saved.files)[0]);
        setOpenTabs(Object.keys(saved.files));
        if (typeof saved.assignment === 'string') setAssignment(saved.assignment);
        if (Array.isArray(saved.messages)) setMessages(saved.messages.filter(m => ['user', 'assistant'].includes(m.role) && typeof m.content === 'string').slice(-40));
        if ([12, 13, 14, 15, 16, 18].includes(saved.fontSize)) setFontSize(saved.fontSize);
      } else setFiles({ 'main.py': STARTER, 'ch08_textFile.txt': story });
      setLoaded(true);
    })();
    fetch('/api/config').then(r => r.json()).then(c => { setAi(c.ai); setModel(c.model); }).catch(() => {});
    runtime.current = new PythonRuntime(setRuntimeState);
    return () => { cancelled = true; runtime.current.destroy(); };
  }, []);
  useEffect(() => {
    if (!loaded) return;
    setSaveStatus('Saving…');
    let cancelled = false;
    const persist = async () => {
      const data = { files, active, assignment, messages: messages.slice(-40), fontSize };
      try {
        if (window.margin) await window.margin.saveWorkspace(data);
        else localStorage.setItem('margin-workspace', JSON.stringify(data));
        if (!cancelled) setSaveStatus('Saved locally');
      } catch { if (!cancelled) setSaveStatus('Save failed — export your file'); }
    };
    // Native writes are queued atomically by the main process, including at quit.
    if (window.margin) { persist(); return () => { cancelled = true; }; }
    const timeout = setTimeout(persist, 200);
    return () => { cancelled = true; clearTimeout(timeout); };
  }, [files, active, assignment, messages, fontSize, loaded]);
  useEffect(() => {
    if (!loaded || runtimeState !== 'ready' || running || !live) return;
    let cancelled = false;
    setAnalyzing(true);
    const timeout = setTimeout(async () => {
      try { const result = await runtime.current.request('analyze', { code }); if (!cancelled) { setAnalysis(result); setAnalysisCode(code); analyzedSource.current = code; setAnalyzing(false); } }
      catch { if (!cancelled) setAnalyzing(false); }
    }, 600);
    return () => { cancelled = true; clearTimeout(timeout); };
  }, [code, loaded, runtimeState, running, live]);
  useEffect(() => { setHint(0); }, [coach.kind]);
  useEffect(() => { if (modal === 'commands') setCommandQuery(''); }, [modal]);
  useEffect(() => { if (hint > 0) document.querySelector('.live-insight')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [hint]);
  useEffect(() => {
    if (!ai || !live || !isFresh || running || !loaded || !code.trim()) return;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      lastObservation.current = Date.now();
      try {
        const result = await fetch('/api/tutor', {
          method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, assignment, diagnostics, question: 'Watch this learner’s current code in the context of their assignment. Give a brief observation (at most 70 words) and one useful next step. Prioritize any actual error. If it looks correct, suggest a test instead of inventing an issue. Do not provide the full solution.', history: [] }),
        });
        const data = await result.json();
        if (!result.ok) throw new Error(data.error || 'AI observation unavailable.');
        if (!controller.signal.aborted) setObservation({ code, assignment, text: data.answer });
      } catch (e) { if (!controller.signal.aborted) setObservation({ code, assignment, error: e.message }); }
    }, Math.max(2500, 10000 - (Date.now() - lastObservation.current)));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [ai, live, code, assignment, isFresh, running, loaded]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4500); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { if (messages.length > 1) chatBottom.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [messages, thinking]);
  useEffect(() => {
    const listener = e => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.target.closest('.cm-editor, textarea')) { e.preventDefault(); runRef.current(); }
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); saveRef.current(); }
      if ((e.metaKey || e.ctrlKey) && e.key === 'o') { e.preventDefault(); importRef.current(); }
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setModal('commands'); }
    };
    window.addEventListener('keydown', listener);
    const unsubscribe = window.margin?.onMenu(action => { if (action === 'run') runRef.current(); if (action === 'open') importRef.current(); if (action === 'save') saveRef.current(); if (action === 'settings') setModal('settings'); if (action === 'new') setModal('new-file'); });
    return () => { window.removeEventListener('keydown', listener); unsubscribe?.(); };
  }, []);

  const updateFile = value => setFiles(prev => ({ ...prev, [active]: value }));
  const openFile = name => { setActive(name); setOpenTabs(tabs => tabs.includes(name) ? tabs : [...tabs, name]); };
  const focusLine = line => {
    if (active !== codeName) { openFile(codeName); setToast(`Open ${codeName}, line ${line}`); return; }
    const view = editor.current;
    if (!view) return;
    const target = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
    view.dispatch({ selection: { anchor: target.from }, scrollIntoView: true }); view.focus();
  };
  async function run() {
    if (running) { runtime.current.stop(); return; }
    if (runtimeState !== 'ready' || !loaded || !codeName) return;
    setRunning(true); setShowTerminal(true); setConsoleTab('Terminal');
    setRunCount(n => n + 1); setLogs([{ text: `python ${codeName}`, stream: 'command' }]);
    const start = performance.now();
    try {
      const result = await runtime.current.request('analyze', { code }); setAnalysis(result); setAnalysisCode(code);
      await runtime.current.request('run', { code, files, filename: codeName }, output => setLogs(prev => [...prev, { text: output.text, stream: output.stream }].slice(-1500)));
      setLogs(prev => [...prev, { text: `Process finished · ${((performance.now() - start) / 1000).toFixed(2)}s`, stream: 'success' }]);
    } catch (error) {
      setLogs(prev => [...prev, { text: error.message.replace(/\n\s*at [\s\S]*$/, ''), stream: 'stderr' }]);
    } finally { setRunning(false); }
  }
  runRef.current = run;
  async function importFiles() {
    if (!window.margin) { fileInput.current.click(); return; }
    try { const incoming = await window.margin.importFiles(); if (incoming?.length) await addFiles(incoming); } catch (e) { setToast(e.message); }
  }
  async function addFiles(incoming) {
    const duplicates = incoming.filter(f => Object.hasOwn(files, f.name));
    if (duplicates.length) { setToast(`Already in workspace: ${duplicates.map(f => f.name).join(', ')}. Rename the file before importing.`); return; }
    const valid = incoming.filter(f => /\.(py|txt|md)$/i.test(f.name) && !/[\\/]/.test(f.name) && f.content.length <= 1000000);
    if (!valid.length) { setToast('Choose .py, .txt, or .md files under 1 MB.'); return; }
    setFiles(prev => ({ ...prev, ...Object.fromEntries(valid.map(f => [f.name, f.content])) }));
    setOpenTabs(prev => [...new Set([...prev, ...valid.map(f => f.name)])]); setActive(valid[0].name); setToast(`Imported ${valid.length} ${valid.length === 1 ? 'file' : 'files'}`);
  }
  importRef.current = importFiles;
  async function exportFile() {
    if (window.margin) { try { const saved = await window.margin.exportFile({ name: active, content: files[active] }); if (saved) setToast('File exported'); } catch (e) { setToast(e.message); } }
    else { const url = URL.createObjectURL(new Blob([files[active]], { type: 'text/plain' })); const a = document.createElement('a'); a.href = url; a.download = active; a.click(); URL.revokeObjectURL(url); }
  }
  saveRef.current = exportFile;
  function newFile(e) {
    e.preventDefault(); const name = fileName.trim();
    if (!/^[\w .-]+\.(py|txt|md)$/.test(name)) { setToast('Use a filename ending in .py, .txt, or .md, without slashes.'); return; }
    if (Object.hasOwn(files, name)) { setToast('A file with that name already exists.'); return; }
    setFiles(prev => ({ ...prev, [name]: '' })); openFile(name); setFileName(''); setModal(null);
  }
  async function ask(text = question) {
    text = text.trim(); if (!text || thinking) return;
    setQuestion(''); setMessages(prev => [...prev, { role: 'user', content: text }]); setThinking(true);
    try {
      let answer;
      if (ai) {
        const result = await fetch('/api/tutor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, assignment, question: text, diagnostics, history: messages.slice(-8) }) });
        const data = await result.json(); if (!result.ok) throw new Error(data.error || 'AI connection failed.'); answer = data.answer;
      } else answer = localReply(text, currentAnalysis, isLab);
      setMessages(prev => [...prev, { role: 'assistant', content: answer }]);
    } catch (e) { setMessages(prev => [...prev, { role: 'assistant', content: `${e.message}\n\nLocal coach: ${localReply(text, currentAnalysis, isLab)}` }]); }
    finally { setThinking(false); }
  }
  function startResize(e, type) {
    e.preventDefault(); const initialX = e.clientX, initialY = e.clientY; const startL = leftWidth, startR = rightWidth, startB = bottomHeight;
    const move = event => { if (type === 'left') setLeftWidth(Math.max(175, Math.min(340, startL + event.clientX - initialX))); if (type === 'right') setRightWidth(Math.max(300, Math.min(520, startR + initialX - event.clientX))); if (type === 'bottom') setBottomHeight(Math.max(120, Math.min(window.innerHeight * 0.6, startB + initialY - event.clientY))); };
    const end = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end);
  }
  async function saveAI(e) {
    e.preventDefault();
    try { const result = await window.margin.configureAI({ key, model }); setAi(result.ai); setKey(''); setToast(result.ai ? 'AI connected. Your key is encrypted on this Mac.' : 'AI disconnected. Local coach is active.'); }
    catch (e) { setToast(e.message); }
  }
  const guidanceLoading = !isFresh || analyzing || runtimeState !== 'ready';
  return <div className="app" style={{ '--sidebar-width': `${leftWidth}px`, '--tutor-width': `${rightWidth}px`, '--terminal-height': `${bottomHeight}px` }}>
    <header className={'titlebar ' + (window.margin ? 'native' : '')}>
      {!window.margin && <div className="traffic-lights" aria-hidden="true"><i/><i/><i/></div>}
      <a className="brand" href="#" onClick={e => { e.preventDefault(); setModal('about'); }}>margin<span className="brand-dot">.</span></a>
      <button className="command-search" onClick={() => setModal('commands')}><Search size={13}/><span>Search files and commands</span><kbd>⌘ K</kbd></button>
      <div className="title-right"><span>YOUR SPACE TO FIGURE IT OUT</span><IconButton icon={PanelRightOpen} label={showTutor ? 'Hide tutor' : 'Show tutor'} onClick={() => setShowTutor(v => !v)}/></div>
    </header>
    <div className="workspace-toolbar">
      <div className="project-identity"><Logo/><div><button className="project-title" onClick={() => setModal('workspace')}>Python fundamentals <ChevronDown size={13}/></button><span>Personal workspace <span className="tiny-dot">·</span> {isLab ? 'Lab 8-2' : 'Custom assignment'}</span></div></div>
      <div className="toolbar-right"><span className="save-status"><CheckCheck size={14}/>{saveStatus}</span><button className="subtle-button assignment-button" onClick={() => { setDraftAssignment(assignment); setModal('assignment'); }}><BookOpen size={15}/>Assignment</button><span className="toolbar-divider"/><button className={'run-button ' + (running ? 'stop' : '')} onClick={run} disabled={(!running && runtimeState !== 'ready') || !loaded || !codeName}>{running ? <Square size={13} fill="currentColor"/> : <Play size={13} fill="currentColor"/>}{running ? 'Stop' : 'Run code'}<kbd>⌘ ↵</kbd></button></div>
    </div>
    <div className={'workspace ' + (!showTutor ? 'tutor-hidden' : '') + (!sidebar ? 'sidebar-hidden' : '')}>
      <nav className="activity-bar" aria-label="Workspace navigation">
        <div><IconButton icon={Files} label="Explorer" className={sidebar === 'files' ? 'active' : ''} onClick={() => setSidebar(sidebar === 'files' ? null : 'files')}/><IconButton icon={Search} label="Search files" className={sidebar === 'search' ? 'active' : ''} onClick={() => setSidebar(sidebar === 'search' ? null : 'search')}/><IconButton icon={BookOpen} label="Learning assignment" onClick={() => { setDraftAssignment(assignment); setModal('assignment'); }}/><IconButton icon={Terminal} label="Toggle terminal" onClick={() => setShowTerminal(v => !v)}/></div>
        <div><IconButton icon={CircleHelp} label="Workspace help" onClick={() => setModal('about')}/><IconButton icon={Settings} label="Settings" onClick={() => setModal('settings')}/><button className="avatar" onClick={() => setModal('workspace')} aria-label="Personal workspace">A</button></div>
      </nav>
      {sidebar && <aside className="explorer">
        <div className="pane-label"><span>{sidebar === 'search' ? 'SEARCH' : 'EXPLORER'}</span><div><IconButton icon={Plus} label="New file" onClick={() => setModal('new-file')}/><IconButton icon={Upload} label="Import files" onClick={importFiles}/></div></div>
        {sidebar === 'search' && <div className="explorer-search"><Search size={14}/><input autoFocus aria-label="Search workspace files" placeholder="Find in files…" value={search} onChange={e => setSearch(e.target.value)}/></div>}
        <div className="folder-label"><ChevronDown size={13}/><FolderOpen size={15}/><span>python-fundamentals</span></div>
        <div className="file-list">{Object.keys(files).filter(name => sidebar !== 'search' || (name + files[name]).toLowerCase().includes(search.toLowerCase())).map(name => <button key={name} className={'file-row ' + (active === name ? 'selected' : '')} onClick={() => openFile(name)}>{name.endsWith('.py') ? <FileCode2 className="python-icon" size={16}/> : <FileText className="text-icon" size={15}/>}<span>{name}</span>{name === codeName && diagnostics.length > 0 && <span className="file-error">{diagnostics.length}</span>}</button>)}</div>
        {sidebar === 'search' && search && !Object.entries(files).some(([n, v]) => (n + v).toLowerCase().includes(search.toLowerCase())) && <p className="empty-search">No matching files.</p>}
        <div className="explorer-spacer"/>
        <div className="assignment-card"><div className="eyebrow"><BookOpen size={13}/>{isLab ? 'YOUR ASSIGNMENT' : 'CURRENT ASSIGNMENT'}</div><h3>{isLab ? 'Every word counts.' : assignment.split('\n')[0].slice(0, 55)}</h3><p>{isLab ? 'Read a story. Count its lines. Find the average words per line.' : 'Your instructions guide the conversation.'}</p><button onClick={() => { setDraftAssignment(assignment); setModal('assignment'); }}>View instructions <ArrowUpRight size={14}/></button><div className="assignment-meta"><span>Python</span><span>File handling</span></div></div>
        <button className="outline-footer" onClick={() => setModal('outline')}><ChevronRight size={12}/><span>OUTLINE</span><Code2 size={13}/></button>
        <div className="resize-handle left" onPointerDown={e => startResize(e, 'left')}/>
      </aside>}
      <main className="editor-pane">
        <div className="editor-tabs"><div className="tabs-scroll">{openTabs.map(name => <div key={name} className={'editor-tab ' + (active === name ? 'active' : '')}><button onClick={() => openFile(name)}>{name.endsWith('.py') ? <FileCode2 className="python-icon" size={15}/> : <FileText size={14}/>}<span>{name}</span>{name === codeName && diagnostics.length > 0 && <span className="tab-error">{diagnostics.length}</span>}</button><button className="close-tab" title={`Close ${name}`} aria-label={`Close ${name}`} disabled={openTabs.length === 1} onClick={() => { const next = openTabs.filter(n => n !== name); setOpenTabs(next); if (active === name) setActive(next[0]); }}><X size={12}/></button></div>)}</div><IconButton icon={MoreHorizontal} label="Editor actions" onClick={() => setModal('commands')}/></div>
        <div className="breadcrumbs"><span>python-fundamentals</span><ChevronRight size={12}/>{active.endsWith('.py') ? <FileCode2 size={13} className="python-icon"/> : <FileText size={13}/>}<span>{active}</span><span className="breadcrumb-right">{active.endsWith('.py') ? 'Python' : 'Plain text'}</span></div>
        <div className="editor-surface">{loaded ? <Editor value={files[active] || ''} filename={active} onChange={updateFile} diagnostics={active === codeName ? diagnostics : []} onCursor={setCursor} editorRef={editor} fontSize={fontSize} onRun={run}/> : <div className="loading-workspace">Opening your workspace…</div>}
          {active.endsWith('.py') && live && <div className={'inline-coach ' + (diagnostics.length ? 'has-issue' : '')}>
            <div className="inline-coach-top"><span className="inline-coach-icon"><Lightbulb size={16}/></span><span>{guidanceLoading ? 'Reading your code…' : coach.title}</span>{!guidanceLoading && <button onClick={() => focusLine(coach.line)}>Ln {coach.line} <ArrowUpRight size={12}/></button>}</div>
            <p>{guidanceLoading ? 'Keep thinking it through. Your feedback will catch up when you pause.' : coach.message}</p>
            <div className="inline-actions"><button onClick={() => { setShowTutor(true); setHint(h => Math.min(h + 1, 2)); }} disabled={guidanceLoading}><Lightbulb size={13}/>Give me a hint <ArrowRight size={13}/></button><span>You’re in the driver’s seat.</span></div>
          </div>}
          <div className="editor-footnote"><span><span className={'status-dot ' + (!live ? 'muted' : '')}/>{live ? 'A second pair of eyes, as you type' : 'Live guidance paused'}</span><button onClick={() => setLive(v => !v)}>{live ? 'Pause guidance' : 'Resume guidance'}</button></div>
        </div>
        {showTerminal && <section className="terminal-pane" aria-label="Python output"><div className="resize-handle bottom" onPointerDown={e => startResize(e, 'bottom')}/><div className="terminal-header"><div className="terminal-tabs">{['Terminal', 'Problems'].map(tab => <button key={tab} className={consoleTab === tab ? 'active' : ''} onClick={() => setConsoleTab(tab)}>{tab}{tab === 'Problems' && <span className="count-badge">{diagnostics.length}</span>}</button>)}</div><div><span className="terminal-runtime"><span className="status-dot"/>Python {runtime.current?.version || ''}</span><IconButton icon={RotateCcw} label="Clear terminal" onClick={() => setLogs([])}/><IconButton icon={X} label="Hide terminal" onClick={() => setShowTerminal(false)}/></div></div>
          <div className="terminal-output" role="log" aria-live="polite">{consoleTab === 'Terminal' ? logs.length ? logs.map((log, i) => <div key={i} className={'log ' + log.stream}>{log.stream === 'command' && <span className="prompt">❯ </span>}{log.text}</div>) : <><div className="terminal-welcome">Your next discovery starts with a run.</div><div className="terminal-muted">{runtimeState === 'loading' ? 'Starting the bundled Python runtime…' : runtimeState === 'failed' ? 'Python could not start. Open Settings to retry.' : 'Python is ready. Your files are available in the workspace.'}</div><div className="terminal-prompt"><span>python-fundamentals</span> <span className="prompt">❯</span><i/></div></> : diagnostics.length ? diagnostics.map((d, i) => <button className="problem-row" key={i} onClick={() => focusLine(d.line)}><TriangleAlert size={14}/><span>{d.title}<small>{codeName} · line {d.line}</small></span><ChevronRight size={14}/></button>) : <div className="terminal-muted">{guidanceLoading ? 'Waiting for analysis…' : 'No syntax issues found. Run your code to check its behavior.'}</div>}</div>
        </section>}
      </main>
      {showTutor && <aside className="tutor-pane" aria-label="Coding tutor"><div className="resize-handle right" onPointerDown={e => startResize(e, 'right')}/>
        <div className="tutor-header"><div><Logo small/><strong>Your coding companion</strong></div><IconButton icon={PanelRightClose} label="Hide tutor" onClick={() => setShowTutor(false)}/></div>
        <div className="tutor-mode"><button className="mode-selector" onClick={() => setModal('settings')}><BookOpen size={13}/>Learning mode<ChevronDown size={12}/></button><button className={'live-pill ' + (!live ? 'paused' : '')} onClick={() => setLive(v => !v)}><span className="status-dot"/>{live ? 'Live' : 'Paused'}</button></div>
        <div className="tutor-scroll">
          <div className="tutor-intro"><span className="eyebrow">A LITTLE GUIDANCE. A LOT OF GROWTH.</span><h1>Let’s think it through<span>.</span></h1><p>Not just code that works.<br/>Code that makes sense to you.</p></div>
          <div className="context-pill"><FileText size={12}/><span>{isLab ? 'Lab 8-2 instructions' : 'Custom assignment'}</span><Check size={12}/><span>In context</span></div>
          {isLab && <section className="learning-path"><div className="section-title"><span>YOUR PATH</span><span>{completed} of 4 <span className="dim">patterns found</span></span></div><div className="progress-track"><i style={{ width: `${completed * 25}%` }}/></div>{['Open the file safely', 'Read it line by line', 'Count lines and words', 'Calculate & print the average'].map((text, i) => <button key={text} className={'path-step ' + (currentAnalysis.checks[i] ? 'done' : currentAnalysis.checks.findIndex(v => !v) === i ? 'current' : '')} onClick={() => ask(['How do I open and read the file once?', 'Explain the for loop', 'How do I count words with split?', 'How do I calculate the average?'][i])}><span className="step-dot">{currentAnalysis.checks[i] ? <Check size={11}/> : <span>{i + 1}</span>}</span><span>{text}</span>{currentAnalysis.checks.findIndex(v => !v) === i && <span className="you-are-here">You’re here</span>}</button>)}</section>}
          <div className="conversation-divider"><span>LET’S WORK ON IT</span><span>{ai ? 'AI tutor' : 'Local coach'}</span></div>
          {messages.map((message, i) => <div className={'chat-message ' + message.role} key={i}>{message.role === 'assistant' ? <Logo small/> : <span className="chat-avatar">A</span>}<div><div className="message-author">{message.role === 'assistant' ? 'Margin' : 'You'}{message.role === 'assistant' && <span>TUTOR</span>}</div><TextContent text={message.content}/></div></div>)}
          {live && !guidanceLoading && <div className="live-insight"><div><span className="status-dot"/><strong>{diagnostics.length ? 'A teachable moment' : 'Your next small step'}</strong><button onClick={() => focusLine(coach.line)}>line {coach.line}</button></div><p>{coach.hint}</p>{hint > 0 && coach.example && <><div className="snippet-label">A SMALL EXAMPLE</div><pre>{coach.example}</pre></>}{hint === 0 && coach.example && <button className="text-link" onClick={() => setHint(1)}>Show me a small example <ArrowRight size={13}/></button>}</div>}
          {live && ai && observation?.code === code && observation?.assignment === assignment && <div className="ai-observation"><div><Sparkles size={13}/><strong>AI observation</strong></div><TextContent text={observation.error ? observation.error + ' Local guidance is still available.' : observation.text}/></div>}
          {!live && <div className="paused-note"><Pause size={14}/>Live guidance is paused. Your tutor chat still works.</div>}
          {thinking && <div className="thinking"><Logo small/><span>Thinking it through<span className="thinking-dots">…</span></span></div>}
          <div ref={chatBottom}/>
        </div>
        <div className="chat-footer"><div className="suggested-prompts"><button onClick={() => ask('Give me a hint')} disabled={thinking}><Lightbulb size={12}/>A little hint</button><button onClick={() => ask('Explain why this happens')} disabled={thinking}>Explain the why</button></div><form className="chat-input" onSubmit={e => { e.preventDefault(); ask(); }}><textarea aria-label="Ask your tutor" placeholder="What’s on your mind?" value={question} maxLength={4000} rows={2} onChange={e => setQuestion(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }}/><div><span><Code2 size={12}/>{codeName || 'No Python file'}<span className="context-dot"/></span><button type="submit" aria-label="Send message" disabled={!question.trim() || thinking}><ArrowUp size={16}/></button></div></form><div className="tutor-caption"><span className="status-dot"/>{ai ? 'AI connected · Observes your code when you pause' : 'Local coach · Your code stays on this device'}</div></div>
      </aside>}
    </div>
    <footer className="statusbar"><div><span className="status-brand"><Logo small/>Made for learning</span><button onClick={() => { setShowTerminal(true); setConsoleTab('Problems'); }}><CircleAlert size={12}/>{diagnostics.filter(d => d.severity === 'error').length}<TriangleAlert size={12}/>{diagnostics.filter(d => d.severity !== 'error').length}</button></div><div><span>Ln {cursor.line}, Col {cursor.column}</span><span>Spaces: 4</span><span>UTF-8</span><button onClick={() => setModal('settings')}><span className={'status-dot ' + (runtimeState !== 'ready' ? 'muted' : '')}/>{runtimeState === 'ready' ? `Python ${runtime.current?.version || ''}` : runtimeState === 'failed' ? 'Runtime unavailable' : 'Starting Python…'}</button><IconButton icon={showTerminal ? PanelBottomClose : PanelBottomOpen} label="Toggle output panel" onClick={() => setShowTerminal(v => !v)}/></div></footer>
    <input ref={fileInput} type="file" multiple accept=".py,.txt,.md" hidden onChange={async e => { try { const values = await Promise.all([...e.target.files].map(async f => ({ name: f.name, content: await f.text() }))); await addFiles(values); } catch (err) { setToast(err.message); } e.target.value = ''; }}/>
    {toast && <div className="toast" role="status"><CircleAlert size={15}/>{toast}<IconButton icon={X} label="Dismiss notification" onClick={() => setToast('')}/></div>}
    {modal === 'assignment' && <Modal title="What are you working on?" subtitle="Give your tutor the assignment, goal, or problem you want to understand." onClose={() => setModal(null)} wide><label className="field-label" htmlFor="assignment">Assignment instructions</label><textarea id="assignment" className="assignment-editor" value={draftAssignment} maxLength={15000} onChange={e => setDraftAssignment(e.target.value)}/><div className="modal-note"><Lightbulb size={15}/>Live Python checks always work. Connect AI for detailed coaching on custom assignments.</div><div className="modal-actions"><button className="subtle-button" onClick={() => setDraftAssignment(DEFAULT_ASSIGNMENT)}>Use Lab 8-2</button><button className="primary-button" disabled={!draftAssignment.trim()} onClick={() => { setAssignment(draftAssignment.trim()); setModal(null); setToast('Assignment updated. Your tutor has the new context.'); }}>Set assignment <ArrowRight size={14}/></button></div></Modal>}
    {modal === 'new-file' && <Modal title="A fresh start." subtitle="Add a Python script, text file, or notes to your workspace." onClose={() => setModal(null)}><form onSubmit={newFile}><label className="field-label" htmlFor="file-name">File name</label><input autoFocus id="file-name" className="text-input" placeholder="experiment.py" value={fileName} onChange={e => setFileName(e.target.value)}/><div className="modal-actions"><button className="primary-button" disabled={!fileName.trim()}>Create file <Plus size={14}/></button></div></form></Modal>}
    {modal === 'settings' && <Modal title="Make room for your thinking." subtitle="A few settings to make Margin feel like yours." onClose={() => setModal(null)}><div className="setting-row"><div><strong>Live guidance</strong><p>Gentle feedback when you pause typing.</p></div><button className={'switch ' + (live ? 'on' : '')} role="switch" aria-checked={live} aria-label="Live guidance" onClick={() => setLive(v => !v)}><i/></button></div><div className="setting-row"><div><strong>Editor text size</strong><p>A little more breathing room.</p></div><select aria-label="Editor text size" value={fontSize} onChange={e => setFontSize(Number(e.target.value))}>{[12, 13, 14, 15, 16, 18].map(n => <option key={n} value={n}>{n} px</option>)}</select></div><div className="setting-row"><div><strong>Python runtime</strong><p>Bundled locally · {runtimeState}</p></div><button className="subtle-button" disabled={running} onClick={() => runtime.current.stop('Runtime restarted.')}>Restart</button></div><div className="settings-section"><h3><Sparkles size={16}/>Optional AI tutor <span className={ai ? 'connected' : ''}>{ai ? 'Connected' : 'Not connected'}</span></h3><p>Get open-ended help with any assignment. With live guidance on, your code and assignment are sent to OpenAI after you pause (at most once per 10 seconds). Chat also shares recent messages. Pause guidance to stop automatic requests. Local checks work without AI.</p>{window.margin ? <form onSubmit={saveAI}><label className="field-label" htmlFor="api-key">OpenAI API key</label><input id="api-key" type="password" className="text-input" placeholder={ai ? 'Enter a new key to replace the saved key' : 'sk-…'} value={key} onChange={e => setKey(e.target.value)} autoComplete="off"/><label className="field-label" htmlFor="model">Model</label><input id="model" className="text-input" value={model} onChange={e => setModel(e.target.value)}/><div className="modal-actions">{ai && <button type="button" className="subtle-button" onClick={async () => { await window.margin.configureAI({ key: '', model }); setAi(false); setToast('AI disconnected'); }}>Disconnect</button>}<button className="primary-button" disabled={!key.trim() || !model.trim()}>Save connection</button></div></form> : <div className="modal-note">For browser development, add OPENAI_API_KEY to .env and restart the server. The macOS app has native key storage.</div>}</div></Modal>}
    {modal === 'commands' && <Modal title="Find your next step." subtitle="Files and workspace commands" onClose={() => setModal(null)}><input className="text-input" aria-label="Find files and commands" autoFocus placeholder="Type to search…" value={commandQuery} onChange={e => setCommandQuery(e.target.value)}/><div className="command-list">{Object.keys(files).filter(name => name.toLowerCase().includes(commandQuery.toLowerCase())).map(name => <button key={name} onClick={() => { openFile(name); setModal(null); }}><FileCode2 size={16}/><span>Open {name}</span><ArrowUpRight size={14}/></button>)}{[[Play, 'Run Python', '⌘ ↵', () => run()], [Plus, 'New file', '', () => setModal('new-file')], [Upload, 'Import files', '⌘ O', importFiles], [Download, 'Export current file', '⌘ S', exportFile], [BookOpen, 'Edit assignment', '', () => { setDraftAssignment(assignment); setModal('assignment'); }], [Code2, 'View worked example', '', () => { const name = 'worked_example.py'; if (!Object.hasOwn(files, name)) setFiles(prev => ({ ...prev, [name]: EXAMPLE })); openFile(name); setToast('Example opened separately. Your own code is preserved.'); }]].filter(([, label]) => label.toLowerCase().includes(commandQuery.toLowerCase())).map(([Icon, label, shortcut, fn]) => <button key={label} onClick={() => { setModal(null); fn(); }}><Icon size={16}/><span>{label}</span><kbd>{shortcut}</kbd></button>)}</div></Modal>}
    {modal === 'workspace' && <Modal title="Your learning workspace." subtitle="Everything you need to try, make mistakes, and try again." onClose={() => setModal(null)}><div className="workspace-stats"><div><strong>{Object.keys(files).length}</strong><span>Files</span></div><div><strong>{runCount}</strong><span>Runs this session</span></div><div><strong>Python</strong><span>Language</span></div></div><p className="modal-body-copy">Your workspace and conversation save automatically on this device. Import your own text files and Python scripts, or start with the supplied lab.</p><div className="modal-actions"><button className="subtle-button" onClick={() => { setModal(null); importFiles(); }}><Upload size={14}/>Import files</button><button className="primary-button" onClick={() => setModal('new-file')}>New file <Plus size={14}/></button></div></Modal>}
    {modal === 'outline' && <Modal title="Code outline" subtitle={active} onClose={() => setModal(null)}>{(files[active] || '').split('\n').map((line, i) => /^\s*(class |def |async def )/.test(line) ? <button key={i} className="outline-item" onClick={() => { setModal(null); focusLine(i + 1); }}><Code2 size={14}/><code>{line.trim()}</code><span>Ln {i + 1}</span></button> : null)}{!/^\s*(class |def |async def )/m.test(files[active] || '') && <p className="modal-body-copy">No functions or classes yet. They’ll appear here as your program grows.</p>}</Modal>}
    {modal === 'about' && <Modal title="Learn in the making." subtitle="Margin · Your coding companion" onClose={() => setModal(null)}><p className="modal-body-copy">A familiar editor, with a little more patience. Write Python, run it, and get guidance that helps you understand what happens next.</p><div className="help-features"><p><Lightbulb size={17}/><span><strong>Hints before answers</strong>Live checks explain syntax and common file-handling mistakes.</span></p><p><Terminal size={17}/><span><strong>Real Python, right here</strong>Runs in an isolated browser worker. No Python installation needed.</span></p><p><BookOpen size={17}/><span><strong>Your assignment in context</strong>Built-in coaching for Lab 8-2; optional AI for broader questions.</span></p></div><div className="shortcut-row"><kbd>⌘ ↵</kbd>Run code<kbd>⌘ K</kbd>Commands<kbd>⌘ S</kbd>Export</div></Modal>}
  </div>;
}
