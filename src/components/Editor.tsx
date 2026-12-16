import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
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
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import * as Y from 'yjs';
import type { ProjectSession } from '../lib/collab';
import { extOf } from '../lib/paths';

export interface EditorHandle {
  goToLine: (line: number) => void;
}

interface Props {
  session: ProjectSession;
  /** Id estable del archivo (no cambia al renombrar). */
  fileId: string;
  path: string;
  /** Lectores: pueden ver y seleccionar, no editar. */
  readOnly?: boolean;
  onCompile: () => void;
}

const latexLang = StreamLanguage.define(stex);

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '14px' },
  '.cm-scroller': { fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace", lineHeight: '1.55' },
  '.cm-gutters': { backgroundColor: 'var(--panel)', borderRight: '1px solid var(--border)', color: 'var(--muted)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--hover)' },
  '.cm-activeLine': { backgroundColor: 'rgba(42, 111, 219, 0.05)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-ySelectionInfo': { fontFamily: 'Inter, -apple-system, sans-serif', fontSize: '11px', padding: '1px 4px', opacity: 1 },
});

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
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  closeBrackets(),
  autocompletion(),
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

export const Editor = forwardRef<EditorHandle, Props>(function Editor({ session, fileId, path, readOnly = false, onCompile }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onCompileRef = useRef(onCompile);
  useEffect(() => {
    onCompileRef.current = onCompile;
  });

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
    ];
    if (isLatex) extensions.push(latexLang);
    if (readOnly) extensions.push(EditorState.readOnly.of(true));
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({ doc: text.toString(), extensions }),
    });
    viewRef.current = view;
    view.focus();
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [session, fileId, isLatex, readOnly]);

  useImperativeHandle(ref, () => ({
    goToLine(line: number) {
      const view = viewRef.current;
      if (!view) return;
      const l = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
      view.dispatch({ selection: { anchor: l.from, head: l.to }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) });
      view.focus();
    },
  }));

  return <div className="editor-host" ref={hostRef} />;
});
