// escritorio-ia: arquivo novo. Markdown das respostas do agente: GFM, código com destaque e botão `Copiar`.
// Seguro: HTML cru vira texto (o react-markdown troca os nós `raw` por texto; nunca usar `rehype-raw`), URLs
// perigosas são limpas pelo `defaultUrlTransform`, links abrem fora do app (a janela manda `_blank` para o
// navegador do sistema) e imagens não são carregadas (viram links).
import './markdown.css';

import { memo, type ReactNode, useEffect, useState } from 'react';
import Markdown, { type Components, type ExtraProps } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';

type HastElement = NonNullable<ExtraProps['node']>;
type HastChild = HastElement['children'][number];

const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS = [rehypeHighlight];

/** O texto de um nó do hast (o código já destacado continua com o texto original nos nós de texto). */
function textOf(node: HastChild | HastElement): string {
  if (node.type === 'text') return node.value;
  if ('children' in node) return node.children.map((child) => textOf(child as HastChild)).join('');
  return '';
}

function codeChild(pre: HastElement | undefined): HastElement | undefined {
  return pre?.children.find(
    (child): child is HastElement => child.type === 'element' && child.tagName === 'code',
  );
}

function languageOf(code: HastElement | undefined): string {
  const classes = code?.properties.className;
  const list = Array.isArray(classes) ? classes.map(String) : [];
  return list.find((c) => c.startsWith('language-'))?.slice('language-'.length) ?? '';
}

type CopyState = 'idle' | 'done' | 'failed';
const COPY_LABEL: Record<CopyState, string> = { idle: 'Copiar', done: 'Copiado', failed: 'Falha ao copiar' };

function CodeBlock({ node, children }: { node?: HastElement; children?: ReactNode }) {
  const code = codeChild(node);
  // O hast termina o bloco com uma quebra de linha que não está no código.
  const raw = code ? textOf(code).replace(/\n$/, '') : '';
  const language = languageOf(code);
  const [copy, setCopy] = useState<CopyState>('idle');
  useEffect(() => {
    if (copy === 'idle') return;
    const timer = setTimeout(() => setCopy('idle'), 1500);
    return () => clearTimeout(timer);
  }, [copy]);

  const onCopy = () => {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!clipboard) {
      setCopy('failed');
      return;
    }
    clipboard.writeText(raw).then(
      () => setCopy('done'),
      () => setCopy('failed'),
    );
  };

  return (
    <div className="chat-code">
      <div className="chat-code-bar">
        <span>{language}</span>
        <button type="button" className="chat-code-copy" onClick={onCopy}>
          {COPY_LABEL[copy]}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

function ExternalLink({ href, children }: { href: string | undefined; children: ReactNode }) {
  // Sem endereço (ou um que o urlTransform limpou, como `javascript:`): só o texto.
  if (!href) return <span>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  );
}

const COMPONENTS: Components = {
  pre: ({ node, children }) => <CodeBlock node={node}>{children}</CodeBlock>,
  a: ({ href, children }) => <ExternalLink href={href}>{children}</ExternalLink>,
  img: ({ src, alt }) => {
    const href = typeof src === 'string' ? src : undefined;
    return <ExternalLink href={href}>{alt || href || 'imagem'}</ExternalLink>;
  },
  table: ({ children }) => (
    <div className="chat-table">
      <table>{children}</table>
    </div>
  ),
};

export const MarkdownView = memo(function MarkdownView({
  text,
  className = '',
  testId,
}: {
  text: string;
  className?: string;
  /** `data-testid` da raiz (o roteiro de aceite lê o texto da resposta por ele). */
  testId?: string;
}) {
  return (
    <div className={`chat-markdown ${className}`} data-testid={testId}>
      <Markdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={COMPONENTS}>
        {text}
      </Markdown>
    </div>
  );
});
