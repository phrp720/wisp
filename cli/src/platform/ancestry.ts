import { spawnSync } from "node:child_process";
import { basename } from "node:path";

export interface ProcessInfo {
  pid: number;
  ppid: number;
  name: string;
  startedAt?: number;
}

export function parsePosix(output: string): ProcessInfo[] {
  return output.split("\n").flatMap((line) => {
    const found = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.+?)\s*$/.exec(line);
    if (!found) return [];
    const started = Date.parse((found[3] as string).replace(/\s+/g, " "));
    return [{ pid: Number(found[1]), ppid: Number(found[2]), name: basename(found[4] as string), ...(Number.isNaN(started) ? {} : { startedAt: started }) }];
  });
}

export function parseWindows(output: string): ProcessInfo[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const [pid, ppid, started, ...name] = line.trim().split(",");
    if (!pid || !ppid || !/^\d+$/.test(pid)) return [];
    const at = Number(started);
    return [{ pid: Number(pid), ppid: Number(ppid), name: name.join(","), ...(Number.isFinite(at) && at > 0 ? { startedAt: at } : {}) }];
  });
}

function listProcesses(): ProcessInfo[] {
  if (process.platform === "win32") {
    const script = "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId),$($_.ParentProcessId),$([DateTimeOffset]::new($_.CreationDate).ToUnixTimeMilliseconds()),$($_.Name)\" }";
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: 4000, windowsHide: true });
    return result.status === 0 ? parseWindows(result.stdout) : [];
  }
  const result = spawnSync("ps", ["-A", "-o", "pid=,ppid=,lstart=,comm="], { encoding: "utf8", timeout: 3000, env: { ...process.env, LC_ALL: "C", LANG: "C" } });
  return result.status === 0 ? parsePosix(result.stdout) : [];
}

export function ancestry(from: number = process.ppid, processes: ProcessInfo[] = listProcesses()): ProcessInfo[] {
  const byPid = new Map(processes.map((entry) => [entry.pid, entry]));
  const chain: ProcessInfo[] = [];
  let at = byPid.get(from);
  while (at && !chain.includes(at) && chain.length < 64) {
    chain.push(at);
    at = at.ppid === at.pid ? undefined : byPid.get(at.ppid);
  }
  return chain;
}
