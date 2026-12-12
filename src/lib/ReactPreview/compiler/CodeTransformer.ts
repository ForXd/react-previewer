import type { FileSystem, TransformOptions } from './types';
import { transformModule } from './ast/processors';
import { moduleSpecifier } from './utils';

interface CompiledFile {
  source: string;
  inlineStyles: Map<string, string>;
  blob: Blob;
}

/** Each compiler retains at most the last successful project's immutable blobs. */
export class CodeTransformer {
  private cache = new Map<string, CompiledFile>();
  private configKey?: string;

  transformFiles(
    files: FileSystem,
    depsInfo: Record<string, string>,
    sourceAttributeNames?: TransformOptions['sourceAttributeNames']
  ) {
    const filenames = Object.keys(files).filter((name) => files[name]);
    // Adding or removing a path can change the target of an extensionless import.
    const configKey = JSON.stringify([[...filenames].sort(), depsInfo, sourceAttributeNames]);
    const next = new Map<string, CompiledFile>();
    const fileUrls = new Map<string, string>();
    const moduleImports: Record<string, string> = {};

    try {
      for (const filename of filenames) {
        const source = files[filename];
        let compiled = this.configKey === configKey ? this.cache.get(filename) : undefined;
        if (
          !compiled || compiled.source !== source ||
          [...compiled.inlineStyles].some(([path, css]) => files[path] !== css)
        ) {
          const inlineStyles = new Map<string, string>();
          const code = /\.(?:tsx?|jsx)$/i.test(filename)
            ? transformModule(source, { filename, files, depsInfo, sourceAttributeNames, inlineStyles })
            : source;
          compiled = {
            source,
            inlineStyles,
            blob: new Blob([code], { type: 'application/javascript' })
          };
        }
        next.set(filename, compiled);

        // Old and new documents have independent lifetimes, even on a cache hit.
        const url = URL.createObjectURL(compiled.blob);
        fileUrls.set(filename, url);
        moduleImports[moduleSpecifier(filename)] = url;
      }
    } catch (error) {
      for (const url of fileUrls.values()) URL.revokeObjectURL(url);
      throw error;
    }

    this.configKey = configKey;
    this.cache = next;
    return { fileUrls, moduleImports };
  }
}
