// escritorio-ia: arquivo novo. Cartão de uma ferramenta usada pelo agente: cabeçalho com `describeTool`, corpo
// recolhível conforme a ferramenta (diff, comando e saída, lista de tarefas…). Nada é desenhado como HTML.
import { describeTool } from '@escritorio-ia/protocol';
import { useState } from 'react';

import { PixelIcon } from '../../components/ui/PixelIcon.js';
import type { ChatItem } from './chatReducer.js';
import { DiffView } from './DiffView.js';
import './cards.css';

type ToolItem = Extract<ChatItem, { kind: 'tool' }>;
type Obj = Record<string, unknown>;

const MAX_TEXT = 20000;

const asObj = (v: unknown): Obj => (v !== null && typeof v === 'object' ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function clip(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… (${text.length - MAX_TEXT} caracteres a mais)` : text;
}

function Pre({ text }: { text: string }) {
  return <pre className="chat-mono chat-pre p-6 bg-bg-dark border border-border">{clip(text)}</pre>;
}

function Output({ item }: { item: ToolItem }) {
  if (!item.result || item.result.content === '') return null;
  return <Pre text={item.result.content} />;
}

function Body({ item }: { item: ToolItem }) {
  const input = asObj(item.input);
  switch (item.name) {
    case 'Edit':
      return <DiffView path={str(input.file_path)} oldText={str(input.old_string)} newText={str(input.new_string)} />;
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits) ? input.edits.map(asObj) : [];
      return (
        <div className="flex flex-col gap-4">
          {edits.map((e, i) => (
            <DiffView key={i} path={str(input.file_path)} oldText={str(e.old_string)} newText={str(e.new_string)} />
          ))}
        </div>
      );
    }
    case 'Write':
      return <DiffView path={str(input.file_path)} oldText="" newText={str(input.content)} />;
    case 'Bash':
      return (
        <div className="flex flex-col gap-4">
          <Pre text={str(input.command)} />
          <Output item={item} />
        </div>
      );
    case 'Read': {
      const offset = typeof input.offset === 'number' ? input.offset : null;
      const limit = typeof input.limit === 'number' ? input.limit : null;
      const range =
        offset !== null && limit !== null
          ? `linhas ${offset} a ${offset + limit - 1}`
          : offset !== null
            ? `a partir da linha ${offset}`
            : limit !== null
              ? `primeiras ${limit} linhas`
              : 'arquivo inteiro';
      return (
        <div className="chat-mono">
          <div>{str(input.file_path)}</div>
          <div className="text-text-muted">{range}</div>
        </div>
      );
    }
    case 'Grep':
    case 'Glob':
      return (
        <div className="flex flex-col gap-4">
          <div className="text-xs text-text-muted">Padrão</div>
          <Pre text={str(input.pattern)} />
          <Output item={item} />
        </div>
      );
    case 'WebFetch':
      return <Pre text={str(input.url)} />;
    case 'WebSearch':
      return <Pre text={str(input.query)} />;
    case 'Task':
    case 'Agent':
      return <div className="text-sm">{str(input.description) || str(input.prompt)}</div>;
    case 'TodoWrite': {
      const todos = Array.isArray(input.todos) ? input.todos.map(asObj) : [];
      return (
        <ul className="m-0 p-0 list-none flex flex-col gap-2 text-sm">
          {todos.map((t, i) => {
            const done = t.status === 'completed';
            return (
              <li key={i} data-done={done ? 'true' : 'false'} className={done ? 'text-text-muted' : undefined}>
                <span aria-hidden="true">{done ? '✓' : '○'}</span> <span>{str(t.content)}</span>
              </li>
            );
          })}
        </ul>
      );
    }
    default:
      return (
        <div className="flex flex-col gap-4">
          <Pre text={JSON.stringify(item.input, null, 2) ?? ''} />
          <Output item={item} />
        </div>
      );
  }
}

/** Abrem já expandidos: o diff e o `+N −M` à vista. */
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write']);
/** O corpo destas não mostra a saída: um erro aparece abaixo dele (nas outras, ele já está na saída). */
const NO_OUTPUT_TOOLS = new Set([...EDIT_TOOLS, 'Read', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'TodoWrite']);

export function ToolCard({ item }: { item: ToolItem }) {
  const [open, setOpen] = useState(() => EDIT_TOOLS.has(item.name));
  const isError = item.result?.isError === true;
  return (
    <div
      className={`border ${isError ? 'border-danger' : 'border-border'} bg-panel text-sm`}
      data-error={isError ? 'true' : 'false'}
      data-testid="tool-card"
      data-tool={item.name}
      data-done={item.result !== null ? 'true' : 'false'}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-6 px-6 py-4 text-left text-text bg-transparent border-0 cursor-pointer"
      >
        <PixelIcon name={open ? 'down' : 'next'} />
        <span className="flex-1 truncate">{describeTool(item.name, item.input)}</span>
        {item.result === null && <span className="text-xs text-text-muted">rodando…</span>}
      </button>
      {open && (
        <div className="flex flex-col gap-4 p-6 border-t border-border">
          <Body item={item} />
          {isError && NO_OUTPUT_TOOLS.has(item.name) && <Output item={item} />}
        </div>
      )}
    </div>
  );
}
