/** Child processes: argument arrays only, a small environment, below-normal priority, timeout and tree kill. */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import os from "node:os";

export interface RunOptions {
  cwd?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  onLine?: (line: string) => void;
  /** Bytes of stdout kept (JSON from large playlists). */
  maxStdout?: number;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

const KEEP_ENV = /^(path|systemroot|windir|systemdrive|temp|tmp|tmpdir|home|userprofile|homedrive|homepath|appdata|localappdata|programdata|lang|lc_all|comspec|pathext)$/i;

export function childEnv(extra: NodeJS.ProcessEnv = {}, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (KEEP_ENV.test(k)) env[k] = v;
  return { ...env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", ...extra };
}

function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => undefined);
  else {
    try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
  }
}

const live = new Set<ChildProcess>();
export function killAll(): void {
  for (const c of live) killTree(c);
}

export function run(cmd: string, args: string[], o: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new Error("Cancelled"));
    const child = spawn(cmd, args, { cwd: o.cwd, env: o.env ?? childEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
    live.add(child);
    if (child.pid) {
      try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* best effort */ }
    }
    const max = o.maxStdout ?? 2 * 1024 * 1024;
    let stdout = "", stderr = "", pending = "", timedOut = false;
    child.stdout!.setEncoding("utf8").on("data", (d: string) => {
      if (stdout.length < max) stdout += d;
      if (!o.onLine) return;
      const parts = (pending + d).split(/\r?\n|\r/);
      pending = parts.pop() ?? "";
      for (const line of parts) o.onLine(line);
    });
    child.stderr!.setEncoding("utf8").on("data", (d: string) => { stderr = (stderr + d).slice(-20_000); });
    const abort = () => killTree(child);
    o.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, o.timeoutMs ?? 120_000);
    const done = () => { clearTimeout(timer); o.signal?.removeEventListener("abort", abort); live.delete(child); };
    child.on("error", (e) => { done(); reject(e); });
    child.on("close", (code) => {
      done();
      if (o.signal?.aborted) return reject(new Error("Cancelled"));
      if (timedOut) return reject(new Error("Timed out."));
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}
