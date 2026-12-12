import { CodeTransformer } from '../../compiler/CodeTransformer';
import { isPreviewDependencyError, type PreviewDependencyError } from '../errors';
import type { PreviewCompileInput } from './types';

export type BabelReply =
  | { result: ReturnType<CodeTransformer['transformFiles']> }
  | { error: { message: string; stack?: string } & Partial<PreviewDependencyError> };

const transformer = new CodeTransformer();
self.onmessage = ({ data }: MessageEvent<PreviewCompileInput>) => {
  let reply: BabelReply;
  try {
    reply = {
      result: transformer.transformFiles(data.files, data.depsInfo, data.sourceAttributeNames)
    };
  } catch (error) {
    // Structured cloning an Error directly loses custom fields and source positions.
    reply = {
      error: {
        ...(isPreviewDependencyError(error) ? error : {}),
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined
      }
    };
  }
  self.postMessage(reply);
};
