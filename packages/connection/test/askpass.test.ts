import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
function install(runAsNode = false, nodeExe = process.execPath) {
  if (!asciiTmp) throw new Error(`os.tmpdir() is not ASCII without spaces: ${tmpdir()}`);
  const dir = mkdtempSync(join(tmpdir(), "askpass-"));
  made.push(dir);
  const cmd = installAskpass({ dir, nodeExe, runAsNode });
  return { dir, cmd, script: join(dir, "askpass.js") };
}
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function run(script: string, prompt: string, env: Record<string, string>) {
  return spawnSync(process.execPath, [script, prompt], { env, encoding: "buffer" });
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
    const r = run(script, "Password: ", { ESCRITORIO_SSH_PW: "x" });
    expect(r.status).toBe(0);
    expect(r.stdout.toString()).toBe("x\n");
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
      installAskpass({ dir: "C:\\Users\\Teste Claudião\\a", nodeExe: "node", runAsNode: false }),
    ).toThrow();
  });

  it("installAskpass writes a cmd that quotes nodeExe and sets ELECTRON_RUN_AS_NODE when asked", () => {
    const a = install(true, "C:\\Program Files\\App\\app.exe");
    const textA = readFileSync(a.cmd, "utf8");
    expect(textA).toContain("set ELECTRON_RUN_AS_NODE=1");
    expect(textA).toContain('"C:\\Program Files\\App\\app.exe" "%~dp0askpass.js" %*');
    expect(readFileSync(a.script, "utf8")).toBe(ASKPASS_SCRIPT);
    const b = install(false, "C:\node\node.exe");
    expect(readFileSync(b.cmd, "utf8")).not.toContain("ELECTRON_RUN_AS_NODE");
  });

  it.skipIf(process.platform !== "win32")("the installed askpass.cmd prints exactly segredo\n", () => {
    const { cmd } = install(false);
    const r = spawnSync("cmd.exe", ["/c", cmd, "root@h's password: "], {
      env: { ...process.env, ESCRITORIO_SSH_PW: "segredo" },
      encoding: "buffer",
    });
    expect(r.status).toBe(0);
    expect(r.stdout.toString("utf8")).toBe("segredo\n");
  });
});
