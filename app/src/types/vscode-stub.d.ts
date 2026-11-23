// O servidor do Pixel Agents (vendor/) importa só tipos de 'vscode' (`import type` em types.ts, fileWatcher.ts e
// assetLoader.ts), para o modo extensão, que o app não usa. Este módulo ambiente declara apenas os dois tipos que
// esses arquivos citam, como `any`, para o `tsc -p app` passar sem o @types/vscode. Em tempo de execução nada muda.
declare module 'vscode' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export type Terminal = any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export type Webview = any;
}
