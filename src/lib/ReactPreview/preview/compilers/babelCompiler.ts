import type { CodeTransformer } from '../../compiler/CodeTransformer';
import { getPreviewDependencies } from '../constant';
import type { BabelReply } from './babel.worker';
import type { PreviewCompiler, PreviewCompileInput, PreviewCompileResult } from './types';

export class BabelPreviewCompiler implements PreviewCompiler {
  private worker?: Worker;
  private workerUrl?: string;
  private transformer?: CodeTransformer;
  private disposed = false;
  // CompilationSession serializes requests, so each worker has at most one caller.
  private pending?: (reply: BabelReply | null) => void;

  async initialize(): Promise<void> {
    if (typeof Worker === 'undefined') return;
    try {
      const { default: source } = await import('virtual:preview-babel-worker');
      if (this.disposed) return;
      this.workerUrl = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
      const worker = new Worker(this.workerUrl, { type: 'module', name: 'react-previewer-babel' });
      worker.onmessage = ({ data }: MessageEvent<BabelReply>) => this.finish(data);
      worker.onmessageerror = worker.onerror = () => this.stopWorker();
      this.worker = worker;
    } catch {
      // Workers may be unavailable under the host's content security policy.
      this.stopWorker();
    }
  }

  async compile(input: PreviewCompileInput): Promise<PreviewCompileResult> {
    const depsInfo = getPreviewDependencies(input.depsInfo);
    const worker = this.worker;
    const reply = worker && await new Promise<BabelReply | null>((resolve) => {
      this.pending = resolve;
      try {
        worker.postMessage({ ...input, depsInfo });
      } catch {
        this.stopWorker();
      }
    });
    if (reply && 'error' in reply) {
      throw Object.assign(new Error(reply.error.message), reply.error);
    }
    const output = reply?.result ?? await this.compileLocally({ ...input, depsInfo });
    return { ...output, entryFile: input.entryFile, transformedFiles: output.fileUrls.size };
  }

  private async compileLocally(input: PreviewCompileInput) {
    if (!this.transformer && !this.disposed) {
      const { CodeTransformer } = await import('../../compiler/CodeTransformer');
      if (!this.disposed) this.transformer = new CodeTransformer();
    }
    if (!this.transformer) throw new Error('Babel compiler disposed');
    return this.transformer.transformFiles(input.files, input.depsInfo, input.sourceAttributeNames);
  }

  private finish(reply: BabelReply | null) {
    // Unmount and construction failures can occur before the first message.
    if (this.workerUrl) URL.revokeObjectURL(this.workerUrl);
    this.workerUrl = undefined;
    this.pending?.(reply);
    this.pending = undefined;
  }

  private stopWorker() {
    this.worker?.terminate();
    this.worker = undefined;
    this.finish(null);
  }

  cleanup(result?: PreviewCompileResult): void {
    if (result) {
      for (const url of result.fileUrls.values()) URL.revokeObjectURL(url);
    } else {
      this.disposed = true;
      this.stopWorker();
      this.transformer = undefined;
    }
  }
}
