// Importação de texto bruto (`./arquivo?raw`): o vitest (Vite) já a entende; os bundlers ganham um plugin.
declare module '*?raw' {
  const content: string;
  export default content;
}
