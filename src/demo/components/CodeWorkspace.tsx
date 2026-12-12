import { memo, useEffect, useState } from 'react';
import type { MonacoCodeEditor, MonacoCodeEditorProps } from '../MonacoCodeEditor';
import type { ErrorInfo, SourceInfo } from '../../lib/ReactPreview';
import type { DemoDefinition } from '../demoCatalog';
import type { PreviewSkin } from '../workbenchConfig';
import { TabList } from './TabList';
import { Icon } from './Icon';

// Give the preview the first network and CPU budget. A slow dependency must
// never prevent the full editor from loading.
const EDITOR_LOAD_DEADLINE_MS = 500;

function ProgressiveEditor({
  previewSettled,
  ...props
}: MonacoCodeEditorProps & { previewSettled: boolean }) {
  const [Editor, setEditor] = useState<typeof MonacoCodeEditor>();
  const [hasFocus, setHasFocus] = useState(false);

  useEffect(() => {
    if (Editor) return;
    const timer = window.setTimeout(() => {
      import('../MonacoCodeEditor')
        .then(({ MonacoCodeEditor }) => setEditor(() => MonacoCodeEditor))
        .catch((error) => console.warn('Monaco failed to load', error));
    }, previewSettled ? 0 : EDITOR_LOAD_DEADLINE_MS);
    return () => window.clearTimeout(timer);
  }, [Editor, previewSettled]);

  // Never replace a focused control mid-keystroke, selection or IME session.
  if (Editor && !hasFocus) return <Editor {...props} />;
  return (
    <textarea
      className="code-editor-input"
      aria-label="代码编辑器"
      value={props.value}
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      onChange={(event) => props.onChange(event.target.value)}
      onFocus={() => setHasFocus(true)}
      onBlur={() => setHasFocus(false)}
    />
  );
}

interface CodeWorkspaceProps {
  demo: DemoDefinition;
  previewSettled: boolean;
  files: Record<string, string>;
  activeFile: string;
  error: ErrorInfo | null;
  skin: PreviewSkin;
  sourceInfo: SourceInfo | null;
  onSelectFile: (file: string) => void;
  onChange: (value: string) => void;
}

export const CodeWorkspace = memo(function CodeWorkspace({
  demo,
  previewSettled,
  files,
  activeFile,
  error,
  skin,
  sourceInfo,
  onSelectFile,
  onChange
}: CodeWorkspaceProps) {
  return (
    <section className="code-workspace" aria-label="多文件编辑器">
      <div className="code-workspace__tabs">
        <TabList
          label="示例文件"
          value={activeFile}
          onChange={onSelectFile}
          className="code-file-tabs"
          items={Object.keys(files).map((file, index) => ({
            value: file,
            label: file,
            icon: file.endsWith('.css') ? (
              <span className="css-icon" aria-hidden="true">
                #
              </span>
            ) : (
              <Icon name="code" />
            ),
            changed: files[file] !== demo.files[file],
            panelId: 'code-file-panel',
            id: `code-file-tab-${index}`
          }))}
        />
        <span className="editor-auto">
          <span className="status-dot status-dot--ready" />
          自动编译
        </span>
      </div>
      <div
        className="code-editor-shell"
        id="code-file-panel"
        role="tabpanel"
        aria-labelledby={`code-file-tab-${Object.keys(files).indexOf(activeFile)}`}
      >
        <ProgressiveEditor
          previewSettled={previewSettled}
          demoId={demo.id}
          fileName={activeFile}
          value={files[activeFile] ?? ''}
          error={error}
          onChange={onChange}
          theme={skin === 'paper' ? 'vs' : 'vs-dark'}
          sourceInfo={sourceInfo}
        />
      </div>
      <footer className="code-workspace__footer">
        <span>
          <Icon name="code" />
          {activeFile.endsWith('.css') ? 'CSS' : 'TypeScript JSX'}
        </span>
        <span>
          {(files[activeFile] ?? '').split('\n').length} 行
          <span className="footer-divider" />
          UTF-8
          <span className="footer-divider" />
          Spaces: 2
        </span>
      </footer>
    </section>
  );
});
