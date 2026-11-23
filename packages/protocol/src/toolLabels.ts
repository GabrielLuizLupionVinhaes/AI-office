/**
 * Rótulo curto, em pt-BR, do que uma ferramenta do Claude está fazendo ("Lendo auth.ts", "Rodando npm test").
 * Usado pelo escritório (status do personagem) e pelo chat. Puro e sem dependências de Node: roda também no
 * navegador.
 */

const COMMAND_MAX = 30;
const DESCRIPTION_MAX = 40;
const TEXT_MAX = 40;

export function describeTool(name: string, input: unknown): string {
  const inp = (input !== null && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  switch (name) {
    case 'Read':
      return withFile('Lendo', inp.file_path, 'um arquivo');
    case 'Write':
      return withFile('Escrevendo', inp.file_path, 'um arquivo');
    case 'Edit':
    case 'MultiEdit':
      return withFile('Editando', inp.file_path, 'um arquivo');
    case 'NotebookEdit':
      return withFile('Editando', inp.notebook_path, 'um notebook');
    case 'Bash': {
      const command = firstLine(inp.command);
      return command ? `Rodando ${shorten(command, COMMAND_MAX)}` : 'Rodando um comando';
    }
    case 'Grep': {
      const pattern = firstLine(inp.pattern);
      return pattern ? `Buscando ${shorten(pattern, TEXT_MAX)}` : 'Buscando no código';
    }
    case 'Glob': {
      const pattern = firstLine(inp.pattern);
      return pattern ? `Procurando ${shorten(pattern, TEXT_MAX)}` : 'Procurando arquivos';
    }
    case 'WebFetch': {
      const host = hostOf(inp.url);
      return host ? `Abrindo ${host}` : 'Abrindo uma página';
    }
    case 'WebSearch': {
      const query = firstLine(inp.query);
      return query ? `Pesquisando ${shorten(query, TEXT_MAX)}` : 'Pesquisando na web';
    }
    case 'Task':
    case 'Agent': {
      const description = firstLine(inp.description);
      return description ? `Subtarefa: ${shorten(description, DESCRIPTION_MAX)}` : 'Rodando uma subtarefa';
    }
    case 'TodoWrite':
      return 'Atualizando a lista de tarefas';
    case 'AskUserQuestion':
      return 'Fazendo uma pergunta';
    case 'ExitPlanMode':
      return 'Apresentando o plano';
    default:
      return `Usando ${name}`;
  }
}

function withFile(verb: string, filePath: unknown, fallback: string): string {
  const name = typeof filePath === 'string' ? baseName(filePath) : '';
  return `${verb} ${name || fallback}`;
}

/** Último segmento de um caminho POSIX (servidor) ou Windows. */
function baseName(p: string): string {
  const parts = p.split(/[\\/]+/).filter((part) => part !== '');
  return parts.at(-1) ?? '';
}

function firstLine(value: unknown): string {
  return typeof value === 'string' ? (value.split(/\r?\n/)[0] ?? '').trim() : '';
}

function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

function hostOf(url: unknown): string {
  if (typeof url !== 'string') return '';
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}
