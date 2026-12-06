import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const name of ["CLAUDECODE", "GEMINI_CLI", "WISP_AGENT"]) delete process.env[name];

const fallback = mkdtempSync(join(tmpdir(), "wisp-tests-"));
process.env["XDG_CONFIG_HOME"] = join(fallback, "config");
process.env["XDG_STATE_HOME"] = join(fallback, "state");
process.env["APPDATA"] = join(fallback, "appdata");
process.env["LOCALAPPDATA"] = join(fallback, "localappdata");
