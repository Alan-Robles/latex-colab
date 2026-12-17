import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import {
  bracketMatching,
  foldGutter,
  HighlightStyle,
  foldKeymap,
  indentOnInput,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState, type Extension } from '@codemirror/state';
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import { latexCompletion, scanProject, type ProjectInfo } from '../lib/latexCompletion';
import * as Y from 'yjs';
import type { ProjectSession } from '../lib/collab';
import { extOf } from '../lib/paths';

export interface EditorHandle {
  goToLine: (line: number) => void;
  /** Inserta en el cursor. `block`: en su propia línea. Devuelve false si no hay editor. */
  insert: (text: string, block: boolean) => boolean;
  /** Línea donde está el cursor (1-based). */
  cursorLine: () => number | null;
}

interface Props {
  session: ProjectSession;
  /** Id estable del archivo (no cambia al renombrar). */
  fileId: string;
  path: string;
  /** Lectores: pueden ver y seleccionar, no editar. */
  readOnly?: boolean;
  onCompile: () => void;
  /** Doble clic en el texto: línea (1-based), para ubicarla en el PDF. */
  onLineClick?: (line: number) => void;
  /** Saltar a una línea (desde el PDF o el log). `n` cambia en cada petición. */
  reveal?: { line: number; n: number } | null;
}

/** Posición y scroll de cada archivo, para que al volver a una pestaña quede donde estaba. */
const memory = new Map<string, { head: number; scroll: number }>();

const latexLang = StreamLanguage.define(stex);

const theme = EditorView.theme(
  {
    '&': { height: '100%', fontSize: '13.5px', color: '#d6d8dd', backgroundColor: 'transparent' },
    '.cm-scroller': { fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace", lineHeight: '1.65' },
    '.cm-content': { caretColor: '#f1f2f4', padding: '12px 0 40vh' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#f1f2f4' },
    '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: '#4b5059' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 14px 0 18px' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#9aa0aa' },
    '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.03)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(92, 148, 255, 0.28) !important' },
    '.cm-selectionMatch': { backgroundColor: 'rgba(92, 148, 255, 0.14)' },
    '&.cm-focused .cm-matchingBracket': { backgroundColor: 'rgba(255, 255, 255, 0.1)', outline: 'none' },
    '.cm-foldGutter span': { color: '#4b5059' },
    '&.cm-focused': { outline: 'none' },
    '.cm-panels': { backgroundColor: '#16171a', color: '#d6d8dd' },
    '.cm-tooltip': { backgroundColor: '#1c1e22', border: '1px solid #33363c', color: '#d6d8dd', borderRadius: '8px' },
    '.cm-tooltip.cm-tooltip-autocomplete': { padding: '4px', boxShadow: '0 12px 32px rgba(0,0,0,0.45)' },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: "'JetBrains Mono', Menlo, monospace", fontSize: '12.5px', maxHeight: '18em', minWidth: '280px' },
    '.cm-tooltip-autocomplete ul li': { padding: '3px 8px', borderRadius: '5px', display: 'flex', alignItems: 'baseline', gap: '10px' },
    '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'rgba(92, 148, 255, 0.22)', color: '#f1f2f4' },
    '.cm-completionLabel': { flexShrink: '0' },
    '.cm-completionMatchedText': { textDecoration: 'none', color: '#82aaff', fontWeight: '600' },
    '.cm-completionDetail': { marginLeft: 'auto', fontFamily: 'Inter, sans-serif', fontStyle: 'normal', fontSize: '11.5px', color: '#8b9099', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '260px' },
    '.cm-completionIcon': { display: 'none' },
    '.cm-snippetField': { backgroundColor: 'rgba(92, 148, 255, 0.14)', borderRadius: '2px' },
    '.cm-ySelectionInfo': { fontFamily: 'Inter, -apple-system, sans-serif', fontSize: '10.5px', fontWeight: '600', padding: '1px 5px', opacity: 1 },
  },
  { dark: true },
);

// Colores del modo stex (LaTeX): comandos azules, argumentos ámbar, comentarios grises.
const highlight = HighlightStyle.define([
  { tag: [t.tagName, t.function(t.variableName)], color: '#82aaff' },
  { tag: [t.bracket, t.squareBracket, t.brace], color: '#e8b86d' },
  { tag: [t.atom, t.string, t.special(t.variableName), t.variableName], color: '#e8b86d' },
  { tag: t.keyword, color: '#c792ea' },
  { tag: t.number, color: '#f78c6c' },
  { tag: t.comment, color: '#6b7280', fontStyle: 'italic' },
  { tag: t.invalid, color: '#ff6b6b' },
]);

// Equivalente a basicSetup pero sin history(): deshacer lo maneja Yjs (solo tus cambios).
const setup: Extension = [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  foldGutter(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(highlight),
  bracketMatching(),
  closeBrackets(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...foldKeymap,
    ...completionKeymap,
    ...yUndoManagerKeymap,
    indentWithTab,
  ]),
];

export const Editor = forwardRef<EditorHandle, Props>(function Editor({ session, fileId, path, readOnly = false, onCompile, onLineClick, reveal }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onCompileRef = useRef(onCompile);
  const onLineClickRef = useRef(onLineClick);
  useEffect(() => {
    onCompileRef.current = onCompile;
    onLineClickRef.current = onLineClick;
  });

  // Datos del proyecto para las sugerencias (etiquetas, bibliografía, archivos). Se recalculan
  // solo cuando el documento cambió desde la última vez.
  const infoRef = useRef<{ dirty: boolean; value: { info: ProjectInfo; allFiles: string[] } | null }>({ dirty: true, value: null });
  useEffect(() => {
    const mark = () => (infoRef.current.dirty = true);
    session.doc.on('update', mark);
    return () => session.doc.off('update', mark);
  }, [session]);
  const getInfo = () => {
    const cache = infoRef.current;
    if (cache.dirty || !cache.value) {
      const files = session.getSnapshot().files;
      const texts = files
        .filter((f) => f.kind === 'text' && /\.(tex|bib|sty|cls)$/.test(f.path))
        .map((f) => ({ path: f.path, text: session.getText(f.path)?.toString() ?? '' }));
      cache.value = { info: scanProject(texts), allFiles: files.map((f) => f.path) };
      cache.dirty = false;
    }
    return cache.value;
  };
  const getInfoRef = useRef(getInfo);
  getInfoRef.current = getInfo;

  // Un EditorView por archivo abierto; se recrea al cambiar de archivo (el texto vive en Yjs).
  const ext = extOf(path);
  const isLatex = ['tex', 'sty', 'cls', 'bib', 'bbx', 'cbx', 'ltx'].includes(ext);
  useEffect(() => {
    const text = session.files.get(fileId)?.get('text');
    if (!(text instanceof Y.Text)) return;
    const extensions: Extension[] = [
      setup,
      EditorView.lineWrapping,
      keymap.of([
        { key: 'Mod-s', preventDefault: true, run: () => (onCompileRef.current(), true) },
        { key: 'Mod-Enter', preventDefault: true, run: () => (onCompileRef.current(), true) },
      ]),
      theme,
      yCollab(text, session.provider.awareness, { undoManager: session.undoManagerFor(text, fileId) }),
      EditorView.domEventHandlers({
        dblclick: (e, view) => {
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
          if (pos !== null) onLineClickRef.current?.(view.state.doc.lineAt(pos).number);
          return false;
        },
      }),
    ];
    if (isLatex) {
      extensions.push(
        latexLang,
        autocompletion({ override: [latexCompletion(() => getInfoRef.current())], activateOnTyping: true, maxRenderedOptions: 60, icons: false }),
      );
    } else {
      extensions.push(autocompletion());
    }
    if (readOnly) extensions.push(EditorState.readOnly.of(true));
    const doc = text.toString();
    const saved = memory.get(fileId);
    const head = saved ? Math.min(saved.head, doc.length) : 0;
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({ doc, extensions, selection: { anchor: head } }),
    });
    viewRef.current = view;
    if (saved) requestAnimationFrame(() => (view.scrollDOM.scrollTop = saved.scroll));
    view.focus();
    return () => {
      memory.set(fileId, { head: view.state.selection.main.head, scroll: view.scrollDOM.scrollTop });
      view.destroy();
      viewRef.current = null;
    };
  }, [session, fileId, isLatex, readOnly]);

  useEffect(() => {
    if (!reveal) return;
    // Espera a que el editor de esta pestaña exista (puede haberse abierto en este mismo render).
    const id = requestAnimationFrame(() => goTo(viewRef.current, reveal.line));
    return () => cancelAnimationFrame(id);
  }, [reveal]);

  useImperativeHandle(ref, () => ({
    goToLine(line: number) {
      goTo(viewRef.current, line);
    },
    insert(text: string, block: boolean) {
      const view = viewRef.current;
      if (!view) return false;
      const { from, to } = view.state.selection.main;
      let t = text;
      if (block) {
        const line = view.state.doc.lineAt(from);
        if (view.state.sliceDoc(line.from, from).trim()) t = `\n${t}`;
        if (view.state.sliceDoc(to, view.state.doc.lineAt(to).to).trim()) t = `${t}\n`;
      }
      view.dispatch({ changes: { from, to, insert: t }, selection: { anchor: from + t.length }, scrollIntoView: true });
      view.focus();
      return true;
    },
    cursorLine() {
      const view = viewRef.current;
      return view ? view.state.doc.lineAt(view.state.selection.main.head).number : null;
    },
  }));

  return <div className="editor-host" ref={hostRef} />;
});

function goTo(view: EditorView | null, line: number) {
  if (!view) return;
  const l = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
  // Solo mueve el cursor al inicio de la línea y la centra; sin seleccionar ni resaltar.
  view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) });
  view.focus();
}
