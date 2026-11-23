// escritorio-ia: arquivo novo. Diff de texto em linhas (adicionadas em verde, removidas em vermelho) com o
// resumo `+N −M` no cabeçalho. Tudo é desenhado como texto: nunca HTML.
import { diffLines } from 'diff';
import { useMemo } from 'react';

import './cards.css';

const MAX_ROWS = 400;

interface Row {
  kind: 'add' | 'del' | 'same';
  text: string;
}

function linesOf(value: string): string[] {
  const lines = value.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function buildDiff(oldText: string, newText: string): { rows: Row[]; added: number; removed: number } {
  const rows: Row[] = [];
  let added = 0;
  let removed = 0;
  for (const part of diffLines(oldText, newText)) {
    const kind = part.added ? 'add' : part.removed ? 'del' : 'same';
    for (const text of linesOf(part.value)) {
      rows.push({ kind, text });
      if (kind === 'add') added++;
      else if (kind === 'del') removed++;
    }
  }
  return { rows, added, removed };
}

const MARK = { add: '+', del: '−', same: ' ' } as const;

export function DiffView({ oldText, newText, path }: { oldText: string; newText: string; path: string }) {
  const { rows, added, removed } = useMemo(() => buildDiff(oldText, newText), [oldText, newText]);
  const shown = rows.slice(0, MAX_ROWS);
  return (
    <div className="border border-border bg-bg-dark" data-testid="diff-view">
      <div className="flex justify-between gap-8 px-6 py-2 text-xs text-text-muted border-b border-border">
        <span className="truncate">{path}</span>
        <span data-testid="diff-summary">{`+${added} −${removed}`}</span>
      </div>
      <div className="chat-mono chat-diff-body">
        {shown.map((row, i) => (
          <div key={i} className="chat-diff-row" data-diff={row.kind}>
            {MARK[row.kind] + ' ' + row.text}
          </div>
        ))}
        {rows.length > shown.length && (
          <div className="chat-diff-row" data-diff="same">{`… mais ${rows.length - shown.length} linhas`}</div>
        )}
      </div>
    </div>
  );
}
