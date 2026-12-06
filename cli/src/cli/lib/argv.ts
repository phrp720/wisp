import { WispError } from "../../core/errors.js";

export function readArgv(argv: string[], commands: Set<string>): string[] {
  if (argv[2] === "help" && argv[3] === "agents") return [...argv.slice(0, 2), "spec", ...argv.slice(4)];
  if (argv[2] === "help" && argv[3] === "all") return [...argv.slice(0, 2), "--help", ...argv.slice(4)];
  if (argv[2] === "help" && argv.length === 3) return [...argv.slice(0, 2), "--help"];
  if (argv[2] === "help" && argv[3] && commands.has(argv[3])) return [...argv.slice(0, 2), argv[3], "--help"];
  if (argv[2] === "--json" && argv.length === 3) return [...argv.slice(0, 2), "status", "--json"];
  const first = argv[2];
  if (!first || first.startsWith("-") || commands.has(first)) return argv;
  const words = argv.slice(2).filter((word) => !word.startsWith("-"));
  throw new WispError(`"${first}" isn't a command`, "UNKNOWN_COMMAND", `To run a pipeline: \`wisp run ${words.map(quoted).join(" ")}\`. \`wisp --help\` lists the commands.`);
}

function quoted(word: string): string {
  return /^[\w./~:@-]+$/.test(word) ? word : `"${word.replace(/"/g, '\\"')}"`;
}
