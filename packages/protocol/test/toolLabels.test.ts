import { describe, expect, it } from 'vitest';
import { describeTool } from '../src/index.js';

describe('describeTool', () => {
  it('Read names the file it reads', () => {
    expect(describeTool('Read', { file_path: '/home/app/src/auth.ts' })).toBe('Lendo auth.ts');
  });

  it('Write names the file it writes', () => {
    expect(describeTool('Write', { file_path: '/home/app/README.md', content: '# x' })).toBe('Escrevendo README.md');
  });

  it('Edit names the file it edits, whatever the separator', () => {
    expect(describeTool('Edit', { file_path: '/srv/api/login.ts', old_string: 'a', new_string: 'b' })).toBe('Editando login.ts');
    expect(describeTool('Edit', { file_path: 'C:\\repo\\main.ts' })).toBe('Editando main.ts');
  });

  it('Bash shows the command, first line only and shortened', () => {
    expect(describeTool('Bash', { command: 'npm test' })).toBe('Rodando npm test');
    expect(describeTool('Bash', { command: 'git status\ngit diff' })).toBe('Rodando git status');
    expect(describeTool('Bash', { command: 'npx vitest run packages/connection/test/hostConnection.test.ts' }))
      .toBe('Rodando npx vitest run packages/connec…'); // 30 caracteres do comando
  });

  it('Grep shows what it searches for', () => {
    expect(describeTool('Grep', { pattern: 'TODO', path: '/home/app' })).toBe('Buscando TODO');
  });

  it('Glob shows the file pattern', () => {
    expect(describeTool('Glob', { pattern: '**/*.ts' })).toBe('Procurando **/*.ts');
  });

  it('WebFetch shows the site', () => {
    expect(describeTool('WebFetch', { url: 'https://docs.example.com/guia?x=1', prompt: 'resuma' })).toBe('Abrindo docs.example.com');
    expect(describeTool('WebFetch', { url: 'não é url' })).toBe('Abrindo uma página');
  });

  it('Task shows the subtask description', () => {
    expect(describeTool('Task', { description: 'Revisar o login', prompt: '…' })).toBe('Subtarefa: Revisar o login');
    expect(describeTool('Agent', { description: 'Mapear as rotas' })).toBe('Subtarefa: Mapear as rotas');
    expect(describeTool('Task', {})).toBe('Rodando uma subtarefa');
  });

  it('falls back to a generic label for unknown tools and missing input', () => {
    expect(describeTool('mcp__github__create_issue', { title: 'x' })).toBe('Usando mcp__github__create_issue');
    expect(describeTool('Read', undefined)).toBe('Lendo um arquivo');
    expect(describeTool('Bash', { command: 42 })).toBe('Rodando um comando');
    expect(describeTool('Grep', null)).toBe('Buscando no código');
  });
});
