import { WispError } from "../../core/errors.js";
import { detectEnvironment } from "../../core/system/environment.js";
import { getPlatform } from "../../platform/index.js";
import { DEFAULT_PORT, startWebServer } from "../../web/server.js";
import { webState } from "../../web/state.js";
import { agentName } from "../../core/system/agent.js";
import { emitJson } from "../lib/context.js";
import type { CommandDef } from "../lib/define.js";
import { bold, cyan, dim, green } from "../lib/format.js";

export interface UiOptions {
  port?: string;
  open?: boolean;
  json?: boolean;
}

export const ui: CommandDef<UiOptions> = {
  name: "ui",
  summary: "Open the web dashboard on this machine: pipelines, what is running, its logs, and History",
  options: [
    ["-p, --port <port>", `the port on 127.0.0.1 (${DEFAULT_PORT}, or the next free one)`],
    ["--no-open", "don't open a browser, only print the address"],
    ["--json", "print { url } as JSON, then keep serving"],
  ],
  examples: ["wisp ui", "wisp ui --port 8080 --no-open"],

  async run(_args, options) {
    const port = options.port === undefined ? undefined : Number(options.port);
    if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)) throw new WispError(`"${options.port}" isn't a port`, "INVALID_INPUT");
    const { PAGE } = await import("../../web/page.generated.js");
    const allowTrust = process.stdin.isTTY === true && process.stdout.isTTY === true && !agentName();
    const server = await startWebServer({ page: PAGE, state: webState({ allowTrust }), ...(port !== undefined ? { port, tries: 1 } : {}) });

    if (options.json) emitJson({ url: server.url, port: server.port });
    else {
      console.log(`${green("●")} ${bold("Wisp")} is at ${cyan(server.url)}`);
      console.log(dim("Only this machine, or a tunnel to it, can open it, and only with that address. Ctrl-C stops it, and any run it started."));
    }
    const environment = detectEnvironment();
    if (options.open !== false && environment.gui) await getPlatform(environment.os).openUrl(server.url).catch(() => undefined);

    await new Promise<void>((done) => {
      const stop = () => {
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
        void server.close().finally(done);
      };
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
    });
    process.exit(0);
  },
};
