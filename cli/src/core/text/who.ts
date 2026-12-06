export interface Starter {
  agent?: string | undefined;
  session?: string | undefined;
  startedAt?: string | undefined;
}

export interface WhoChoice {
  value: string;
  label: string;
  count: number;
  nested?: boolean;
}

export function whoChoices(items: Starter[], format: (iso: string) => string): WhoChoice[] {
  const agents = new Map<string, { count: number; sessions: Map<string, { count: number; first: string }> }>();
  let you = 0;
  for (const item of items) {
    if (!item.agent) {
      you += 1;
      continue;
    }
    const agent = agents.get(item.agent) ?? { count: 0, sessions: new Map() };
    agent.count += 1;
    if (item.session) {
      const session = agent.sessions.get(item.session) ?? { count: 0, first: item.startedAt ?? "" };
      session.count += 1;
      if (item.startedAt && (!session.first || item.startedAt < session.first)) session.first = item.startedAt;
      agent.sessions.set(item.session, session);
    }
    agents.set(item.agent, agent);
  }
  const choices: WhoChoice[] = [{ value: "", label: "Everyone", count: items.length }];
  if (you > 0) choices.push({ value: "you", label: "You", count: you });
  for (const [name, agent] of [...agents].sort(([left], [right]) => left.localeCompare(right))) {
    choices.push({ value: `agent:${name}`, label: name, count: agent.count });
    const sessions = [...agent.sessions].sort(([, left], [, right]) => right.first.localeCompare(left.first));
    for (const [id, session] of sessions) choices.push({ value: `session:${id}`, label: session.first ? `Session from ${format(session.first)}` : "A session", count: session.count, nested: true });
  }
  return choices;
}

export function startedBy(who: string, item: Starter): boolean {
  if (!who) return true;
  if (who === "you") return !item.agent;
  if (who.startsWith("agent:")) return item.agent === who.slice("agent:".length);
  if (who.startsWith("session:")) return item.session === who.slice("session:".length);
  return true;
}
