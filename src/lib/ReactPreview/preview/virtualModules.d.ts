declare module 'virtual:preview-react' {
  const sources: Record<string, string>;
  export default sources;
}

declare module 'virtual:preview-babel-worker' {
  const source: string;
  export default source;
}
