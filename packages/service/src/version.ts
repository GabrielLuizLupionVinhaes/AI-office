// O build (esbuild `define`) troca __SERVICE_VERSION__ pela versão final; em testes e dev não há define.
declare const __SERVICE_VERSION__: string | undefined;

export const SERVICE_VERSION: string = typeof __SERVICE_VERSION__ === 'string' ? __SERVICE_VERSION__ : '0.0.0-dev';
