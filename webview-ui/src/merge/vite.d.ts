/** What Vite's import suffixes give the merge app (the repo does not load `vite/client`). */
declare module '*?worker&inline' {
  const WorkerConstructor: new () => Worker;
  export default WorkerConstructor;
}

declare module '*.wasm?url' {
  const url: string;
  export default url;
}

/** An editor module the package ships without typings; imported for what it registers. */
declare module 'monaco-editor/editor/contrib/suggest/browser/suggestController';
