import type { SourceAttributeNameOverrides } from '../preview/sourceAttributes';

export type FileSystem = Record<string, string>;

export interface TransformOptions {
  filename: string;
  files: FileSystem;
  depsInfo?: Record<string, string>;
  sourceAttributeNames?: SourceAttributeNameOverrides;
  /** CSS is embedded in the generated JS, so its content affects cache validity. */
  inlineStyles?: Map<string, string>;
}
