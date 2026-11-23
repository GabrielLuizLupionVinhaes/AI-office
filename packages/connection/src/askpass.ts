import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Pasta padrão do auxiliar: <localAppData>\escritorio-ia\askpass */
export function defaultAskpassDir(localAppData: string): string {
  return `${localAppData.replace(/[\\/]+$/, "")}\\escritorio-ia\\askpass`;
}

/** O ssh.exe não inicia o SSH_ASKPASS de caminho com espaço ou fora de ASCII. */
export function assertAsciiPath(dir: string): void {
  if (!/^[\x21-\x7e]+$/.test(dir)) {
    throw new Error(
      `Pasta do auxiliar de senha invalida (use apenas ASCII, sem espacos): ${dir}`,
    );
  }
}

// CommonJS puro (sem imports): roda com node e com Electron como node. Só responde ao pedido de login do OpenSSH,
// "%.30s@%.128s's password: ": nunca aos de troca de senha ("old"/"new"/"Retype") nem à senha de uma chave.
export const ASKPASS_SCRIPT = `"use strict";
var prompt = process.argv.slice(2).join(" ");
if (!/^\\S+@\\S+'s password:\\s*$/i.test(prompt)) process.exit(1);
var pw = process.env.ESCRITORIO_SSH_PW;
if (!pw) process.exit(1);
process.stdout.write(pw + "\\n");
`;

/**
 * Grava o askpass.cmd e o askpass.js na pasta. O .cmd roda o Node de ESCRITORIO_ASKPASS_NODE, que o sshExec põe
 * no ambiente de todo ssh.exe: o cmd.exe lê o .cmd na página de código OEM, e um caminho com acento escrito nele
 * não seria achado; pelo ambiente ele chega inteiro.
 */
export function installAskpass(opts: {
  dir: string;
  runAsNode: boolean;
}): string {
  assertAsciiPath(opts.dir);
  mkdirSync(opts.dir, { recursive: true });
  const lines = ["@echo off"];
  if (opts.runAsNode) lines.push("set ELECTRON_RUN_AS_NODE=1");
  lines.push('"%ESCRITORIO_ASKPASS_NODE%" "%~dp0askpass.js" %*');
  const cmdPath = join(opts.dir, "askpass.cmd");
  writeFileSync(join(opts.dir, "askpass.js"), ASKPASS_SCRIPT);
  writeFileSync(cmdPath, lines.join("\r\n") + "\r\n");
  return cmdPath;
}
