import { describe, it, expect, afterAll } from "vitest";
import { copyFileSync, linkSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import {
  defaultAskpassDir,
  assertAsciiPath,
  installAskpass,
  ASKPASS_SCRIPT,
} from "../src/askpass.js";

const asciiTmp = /^[\x21-\x7e]+$/.test(tmpdir());
const made: string[] = [];
function install(runAsNode = false) {
  if (!asciiTmp) throw new Error(`os.tmpdir() is not ASCII without spaces: ${tmpdir()}`);
  const dir = mkdtempSync(join(tmpdir(), "askpass-"));
  made.push(dir);
  const cmd = installAskpass({ dir, runAsNode });
  return { dir, cmd, script: join(dir, "askpass.js") };
}
afterAll(() => {
  // O node.exe ligado numa pasta pode ficar preso por um instante (antivírus) depois que o processo sai.
  for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function run(script: string, prompt: string | string[], env: Record<string, string>) {
  return spawnSync(process.execPath, [script, ...(Array.isArray(prompt) ? prompt : [prompt])], { env, encoding: "buffer" });
}

describe("askpass", () => {
  it("prints exactly the password and a newline for a password prompt", () => {
    const { script } = install();
    const out = execFileSync(process.execPath, [script, "root@10.0.0.1's password: "], {
      env: { ESCRITORIO_SSH_PW: "segredo" },
    });
    expect(out.toString("utf8")).toBe("segredo\n");
    expect(out.length).toBe(8);
  });

  it("matches 'password' case-insensitively", () => {
    const { script } = install();
    const r = run(script, "root@h's Password: ", { ESCRITORIO_SSH_PW: "x" });
    expect(r.status).toBe(0);
    expect(r.stdout.toString()).toBe("x\n");
  });

  it("answers the OpenSSH login prompt, also when it arrives split into arguments", () => {
    // O OpenSSH monta o pedido como "%.30s@%.128s's password: "; sem aspas, ele chega em dois argumentos.
    const { script } = install();
    for (const prompt of ["root@1.2.3.4's password: ", ["root@h's", "password:"]]) {
      const r = run(script, prompt, { ESCRITORIO_SSH_PW: "x" });
      expect(r.status, String(prompt)).toBe(0);
      expect(r.stdout.toString(), String(prompt)).toBe("x\n");
    }
  });

  it("refuses password-change prompts and other prompts that mention password", () => {
    const { script } = install();
    const prompts = [
      "Enter root@h's old password: ",
      "Enter root@h's new password: ",
      "Retype root@h's new password: ",
      "Enter passphrase for key 'C:/x/password.key': ",
      "Password: ",
    ];
    for (const prompt of prompts) {
      const r = run(script, prompt, { ESCRITORIO_SSH_PW: "segredo" });
      expect(r.status, prompt).toBe(1);
      expect(r.stdout.length, prompt).toBe(0);
    }
  });

  it("refuses prompts that are not password prompts", () => {
    const { script } = install();
    const r = run(script, "Enter passphrase for key '/home/u/.ssh/id_ed25519': ", {
      ESCRITORIO_SSH_PW: "segredo",
    });
    expect(r.status).toBe(1);
    expect(r.stdout.length).toBe(0);
  });

  it("exits 1 without ESCRITORIO_SSH_PW", () => {
    const { script } = install();
    const r = run(script, "root@h's password: ", {});
    expect(r.status).toBe(1);
    expect(r.stdout.length).toBe(0);
    const r2 = run(script, "root@h's password: ", { ESCRITORIO_SSH_PW: "" });
    expect(r2.status).toBe(1);
    expect(r2.stdout.length).toBe(0);
  });

  it("assertAsciiPath rejects spaces and accents", () => {
    expect(() => assertAsciiPath("C:\\Users\\User\\AppData\\Local\\escritorio-ia\\askpass")).not.toThrow();
    expect(() => assertAsciiPath("C:\\Users\\Teste Claudio\\x")).toThrow();
    expect(() => assertAsciiPath("C:\\Users\\Claudião\\x")).toThrow();
  });

  it("defaultAskpassDir is under localAppData", () => {
    expect(defaultAskpassDir("C:\\Users\\User\\AppData\\Local")).toBe(
      "C:\\Users\\User\\AppData\\Local\\escritorio-ia\\askpass",
    );
  });

  it("installAskpass refuses a non-ASCII folder", () => {
    expect(() =>
      installAskpass({ dir: "C:\\Users\\Teste Claudião\\a", runAsNode: false }),
    ).toThrow();
  });

  it("installAskpass writes a cmd that quotes nodeExe and sets ELECTRON_RUN_AS_NODE when asked", () => {
    // O caminho do Node não fica no .cmd (o cmd.exe o leria na página de código OEM): vem do ambiente, entre aspas.
    const a = install(true);
    expect(readFileSync(a.cmd, "utf8")).toBe(
      '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%ESCRITORIO_ASKPASS_NODE%" "%~dp0askpass.js" %*\r\n',
    );
    expect(readFileSync(a.script, "utf8")).toBe(ASKPASS_SCRIPT);
    const b = install(false);
    expect(readFileSync(b.cmd, "utf8")).toBe('@echo off\r\n"%ESCRITORIO_ASKPASS_NODE%" "%~dp0askpass.js" %*\r\n');
  });

  it.skipIf(process.platform !== "win32")("the installed askpass.cmd prints exactly segredo\n", () => {
    const { cmd } = install(false);
    const r = spawnSync("cmd.exe", ["/c", cmd, "root@h's password: "], {
      env: { ...process.env, ESCRITORIO_ASKPASS_NODE: process.execPath, ESCRITORIO_SSH_PW: "segredo" },
      encoding: "buffer",
    });
    expect(r.status).toBe(0);
    expect(r.stdout.toString("utf8")).toBe("segredo\n");
  });

  it.skipIf(process.platform !== "win32")("the installed askpass.cmd runs a node whose path has accents", () => {
    // Como o Electron do app em ...\Teste Claudião\...\electron.exe: o mesmo node.exe, ligado numa pasta com acento.
    const accented = mkdtempSync(join(tmpdir(), "askpass-nó-ção-"));
    made.push(accented);
    const node = join(accented, "nóde.exe");
    try {
      linkSync(process.execPath, node);
    } catch {
      copyFileSync(process.execPath, node);
    }
    const { cmd } = install(false);
    const r = spawnSync("cmd.exe", ["/c", cmd, "root@h's password: "], {
      env: { ...process.env, ESCRITORIO_ASKPASS_NODE: node, ESCRITORIO_SSH_PW: "x" },
      encoding: "buffer",
    });
    expect(r.stderr.toString("utf8")).toBe("");
    expect(r.stdout.toString("utf8")).toBe("x\n");
    expect(r.status).toBe(0);
  }, 60_000);
});
