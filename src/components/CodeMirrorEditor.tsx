import { useEffect, useRef } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { bracketMatching, indentOnInput, StreamLanguage } from '@codemirror/language';
import { linter, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
import { oneDark } from '@codemirror/theme-one-dark';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { xml } from '@codemirror/lang-xml';
import { json } from '@codemirror/lang-json';
import { yaml } from '@codemirror/lang-yaml';
import { kotlin, dart } from '@codemirror/legacy-modes/mode/clike';
import { groovy } from '@codemirror/legacy-modes/mode/groovy';
import type { BuildDiagnostic } from '../types/app-builder.ts';

interface CodeMirrorEditorProps {
  filePath: string;
  value: string;
  themeMode: 'dark' | 'light';
  diagnostics?: BuildDiagnostic[];
  focusLine?: number | null;
  onChange: (nextValue: string) => void;
  onSaveShortcut?: () => void;
}

function resolveLanguageExtension(filePath: string) {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.java')) return java();
  if (lower.endsWith('.kt') || lower.endsWith('.kts')) return StreamLanguage.define(kotlin);
  if (lower.endsWith('.dart')) return StreamLanguage.define(dart);
  if (lower.endsWith('.gradle')) return StreamLanguage.define(groovy);
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return html();
  if (lower.endsWith('.css')) return css();
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.ts')) {
    return javascript({ typescript: lower.endsWith('.ts') });
  }
  if (lower.endsWith('.xml')) return xml();
  if (lower.endsWith('.json')) return json();
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return yaml();
  return [];
}

const lightThemeExtension = EditorView.theme({
  '&': { backgroundColor: '#FFFFFF', color: '#0F172A' },
  '.cm-gutters': { backgroundColor: '#F8FAFC', color: '#64748B', borderRight: '1px solid #E2E8F0' },
  '.cm-activeLine': { backgroundColor: '#F1F5F9' },
  '.cm-activeLineGutter': { backgroundColor: '#E2E8F0' },
});

export function CodeMirrorEditor({
  filePath,
  value,
  themeMode,
  diagnostics = [],
  focusLine,
  onChange,
  onSaveShortcut,
}: CodeMirrorEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartmentRef = useRef(new Compartment());
  const themeCompartmentRef = useRef(new Compartment());
  const lintCompartmentRef = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSaveShortcut);
  const lastFileRef = useRef(filePath);

  onChangeRef.current = onChange;
  onSaveRef.current = onSaveShortcut;

  const makeLintExtension = (diags: BuildDiagnostic[]) =>
    linter((view) => {
      const items: CmDiagnostic[] = [];
      for (const d of diags) {
        const lineNum = Math.min(Math.max(1, d.line), view.state.doc.lines);
        const lineObj = view.state.doc.line(lineNum);
        items.push({
          from: lineObj.from,
          to: Math.max(lineObj.from, lineObj.to),
          severity: d.severity === 'warning' ? 'warning' : 'error',
          message: d.messageAr || d.message,
        });
      }
      return items;
    });

  useEffect(() => {
    if (!hostRef.current) return;
    const saveKeyBinding = { key: 'Mod-s', run: () => { onSaveRef.current?.(); return true; } };
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        history(),
        indentOnInput(),
        bracketMatching(),
        autocompletion(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        keymap.of([saveKeyBinding, indentWithTab, ...defaultKeymap, ...historyKeymap, ...completionKeymap, ...searchKeymap]),
        langCompartmentRef.current.of(resolveLanguageExtension(filePath)),
        themeCompartmentRef.current.of(themeMode === 'dark' ? oneDark : lightThemeExtension),
        lintCompartmentRef.current.of(makeLintExtension(diagnostics)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString());
        }),
      ],
    });
    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    return () => { view.destroy(); viewRef.current = null; };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (lastFileRef.current !== filePath) {
      lastFileRef.current = filePath;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        effects: langCompartmentRef.current.reconfigure(resolveLanguageExtension(filePath)),
      });
    } else if (view.state.doc.toString() !== value) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    }
  }, [filePath, value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: themeCompartmentRef.current.reconfigure(themeMode === 'dark' ? oneDark : lightThemeExtension) });
  }, [themeMode]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: lintCompartmentRef.current.reconfigure(makeLintExtension(diagnostics)) });
  }, [diagnostics]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !focusLine || focusLine < 1) return;
    const clampedLine = Math.min(focusLine, view.state.doc.lines);
    const lineInfo = view.state.doc.line(clampedLine);
    view.dispatch({
      selection: { anchor: lineInfo.from },
      effects: EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
    });
    view.focus();
  }, [focusLine, filePath]);

  return <div ref={hostRef} dir="ltr" data-testid="codemirror-editor" className="h-full w-full overflow-hidden text-left" />;
}
