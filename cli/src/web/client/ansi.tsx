import type { CSSProperties, ReactNode } from "react";

const BASIC = Array.from({ length: 8 }, (_, at) => `var(--ansi-${at})`);
const BRIGHT = Array.from({ length: 8 }, (_, at) => `var(--ansi-${at + 8})`);

interface Pen {
  color?: string;
  background?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export interface Span {
  text: string;
  pen: Pen;
}

export function color256(code: number): string {
  if (code < 8) return BASIC[code] as string;
  if (code < 16) return BRIGHT[code - 8] as string;
  if (code >= 232) {
    const level = 8 + (code - 232) * 10;
    return `rgb(${level},${level},${level})`;
  }
  const index = code - 16;
  const scale = [0, 95, 135, 175, 215, 255];
  return `rgb(${scale[Math.floor(index / 36)]},${scale[Math.floor(index / 6) % 6]},${scale[index % 6]})`;
}

export function parseAnsi(line: string): Span[] {
  const spans: Span[] = [];
  let pen: Pen = {};
  let at = 0;
  const pattern = /\u001B\[([0-9;]*)m/g;
  for (let match = pattern.exec(line); match; match = pattern.exec(line)) {
    if (match.index > at) spans.push({ text: line.slice(at, match.index), pen });
    pen = apply(pen, (match[1] ?? "").split(";").map((part) => (part === "" ? 0 : Number(part))));
    at = pattern.lastIndex;
  }
  if (at < line.length) spans.push({ text: line.slice(at), pen });
  return spans.map((span) => ({ ...span, text: span.text.replace(/\u001B\[[0-9;?]*[A-Za-z]/g, "") })).filter((span) => span.text.length > 0);
}

function apply(current: Pen, codes: number[]): Pen {
  let pen = { ...current };
  for (let at = 0; at < codes.length; at += 1) {
    const code = codes[at] as number;
    if (code === 0) pen = {};
    else if (code === 1) pen.bold = true;
    else if (code === 2) pen.dim = true;
    else if (code === 3) pen.italic = true;
    else if (code === 4) pen.underline = true;
    else if (code === 22) {
      delete pen.bold;
      delete pen.dim;
    } else if (code === 23) delete pen.italic;
    else if (code === 24) delete pen.underline;
    else if (code >= 30 && code <= 37) pen.color = BASIC[code - 30] as string;
    else if (code >= 90 && code <= 97) pen.color = BRIGHT[code - 90] as string;
    else if (code === 39) delete pen.color;
    else if (code >= 40 && code <= 47) pen.background = BASIC[code - 40] as string;
    else if (code >= 100 && code <= 107) pen.background = BRIGHT[code - 100] as string;
    else if (code === 49) delete pen.background;
    else if (code === 38 || code === 48) {
      const field = code === 38 ? "color" : "background";
      if (codes[at + 1] === 5 && codes[at + 2] !== undefined) {
        pen[field] = color256(codes[at + 2] as number);
        at += 2;
      } else if (codes[at + 1] === 2 && codes[at + 4] !== undefined) {
        pen[field] = `rgb(${codes[at + 2]},${codes[at + 3]},${codes[at + 4]})`;
        at += 4;
      }
    }
  }
  return pen;
}

const LIGHT_ON_COLOUR = new Set(["var(--ansi-7)", "var(--ansi-15)"]);

export function style(pen: Pen): CSSProperties | undefined {
  if (Object.keys(pen).length === 0) return undefined;
  const color = pen.background && (!pen.color || LIGHT_ON_COLOUR.has(pen.color)) ? "#ffffff" : pen.color;
  return {
    ...(color ? { color } : {}),
    ...(pen.background ? { background: pen.background } : {}),
    ...(pen.bold ? { fontWeight: 700 } : {}),
    ...(pen.dim ? (pen.color ? { opacity: 0.75 } : { color: "var(--secondary)" }) : {}),
    ...(pen.italic ? { fontStyle: "italic" } : {}),
    ...(pen.underline ? { textDecoration: "underline" } : {}),
  };
}

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>()]+[^\s"'<>().,;:!?]/g;

export function linkify(text: string): (string | { url: string })[] {
  const parts: (string | { url: string })[] = [];
  let at = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    if ((match.index ?? 0) > at) parts.push(text.slice(at, match.index));
    parts.push({ url: match[0] });
    at = (match.index ?? 0) + match[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

export function AnsiLine({ line }: { line: string }): ReactNode {
  const spans = parseAnsi(line);
  if (spans.length === 0) return " ";
  return spans.map((span, at) => (
    <span key={at} style={style(span.pen)}>
      {linkify(span.text).map((part, index) =>
        typeof part === "string" ? (
          part
        ) : (
          <a key={index} href={part.url} target="_blank" rel="noreferrer noopener" className="log-link">
            {part.url}
          </a>
        ),
      )}
    </span>
  ));
}

export function plain(line: string): string {
  return parseAnsi(line)
    .map((span) => span.text)
    .join("");
}
