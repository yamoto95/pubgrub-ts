export type YamlValue = string | boolean | null | YamlValue[] | { [key: string]: YamlValue };

export class YamlLiteError extends Error {
  readonly line: number;
  constructor(message: string, line: number) {
    super(`${message} (line ${line})`);
    this.name = "YamlLiteError";
    this.line = line;
  }
}

interface Line {
  indent: number;
  text: string;
  no: number;
  /** The value of a block scalar (`|` / `>`) started on this line. */
  block?: string;
}

/** `key: |`, `key: >-`, `- |2` ...: a block scalar header at the end of a line. */
const BLOCK_HEADER = /(?:^-|:)\s+([|>])([1-9][+-]?|[+-][1-9]?)?(?:\s+#.*)?$/;

/**
 * Minimal YAML reader covering just what pnpm-lock.yaml (v9) uses: block maps,
 * block sequences of scalars, quoted/plain/block scalars and one-level flow
 * maps/sequences. Plain scalars are never converted to numbers.
 */
export function parseYamlLite(text: string): { [key: string]: YamlValue } {
  const raws = text.split(/\r?\n/);
  const lines: Line[] = [];
  for (let i = 0; i < raws.length; i++) {
    const raw = raws[i] as string;
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    if (lines.length === 0 && indent === 0 && /^---(\s+#.*)?$/.test(trimmed)) continue;
    const line: Line = { indent, text: trimmed, no: i + 1 };
    const header = BLOCK_HEADER.exec(trimmed);
    if (header) {
      const [value, next] = readBlockScalar(raws, i + 1, indent, header[1] as string, header[2]);
      line.block = value;
      i = next - 1;
    }
    lines.push(line);
  }
  if (lines.length === 0) return {};
  const first = lines[0] as Line;
  const [value, next] = parseBlock(lines, 0, first.indent);
  const extra = lines[next];
  if (extra) throw new YamlLiteError("unexpected indentation", extra.no);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new YamlLiteError("top level must be a map", first.no);
  }
  return value;
}

function isSeqItem(text: string): boolean {
  return text === "-" || text.startsWith("- ");
}

function parseBlock(lines: Line[], start: number, indent: number): [YamlValue, number] {
  const first = lines[start] as Line;
  return isSeqItem(first.text)
    ? parseSequence(lines, start, indent)
    : parseMap(lines, start, indent);
}

function parseSequence(lines: Line[], start: number, indent: number): [YamlValue, number] {
  const items: YamlValue[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i] as Line;
    if (line.indent !== indent || !isSeqItem(line.text)) break;
    const rest = line.text.slice(1).trim();
    if (rest === "") throw new YamlLiteError("empty sequence item is not supported", line.no);
    if (/^(['"]?)[^'"]*\1:(\s|$)/.test(rest)) {
      throw new YamlLiteError("maps inside sequences are not supported", line.no);
    }
    items.push(line.block ?? parseScalar(rest, line.no));
    i++;
  }
  return [items, i];
}

function parseMap(lines: Line[], start: number, indent: number): [YamlValue, number] {
  const map: { [key: string]: YamlValue } = {};
  let i = start;
  while (i < lines.length) {
    const line = lines[i] as Line;
    if (line.indent < indent) break;
    if (line.indent > indent) throw new YamlLiteError("unexpected indentation", line.no);
    if (isSeqItem(line.text)) throw new YamlLiteError("unexpected sequence item", line.no);
    const [key, rest] = splitKeyValue(line.text, line.no);
    i++;
    if (rest !== "") {
      map[key] = line.block ?? parseInline(rest, line.no);
      continue;
    }
    const child = lines[i];
    if (child && child.indent > indent) {
      const [value, next] = parseBlock(lines, i, child.indent);
      map[key] = value;
      i = next;
    } else if (child && child.indent === indent && isSeqItem(child.text)) {
      const [value, next] = parseSequence(lines, i, indent);
      map[key] = value;
      i = next;
    } else {
      map[key] = null;
    }
  }
  return [map, i];
}

/** Split `key: value` at the first colon outside quotes that ends the line or precedes a space. */
function splitKeyValue(text: string, no: number): [string, string] {
  const quote = text[0];
  if (quote === "'" || quote === '"') {
    const [key, end] = readQuoted(text, 0, no);
    const after = text.slice(end);
    if (after !== ":" && !after.startsWith(": ")) {
      throw new YamlLiteError("expected ':' after quoted key", no);
    }
    return [key, after.slice(1).trim()];
  }
  for (let j = 0; j < text.length; j++) {
    if (text[j] === ":" && (j === text.length - 1 || text[j + 1] === " ")) {
      return [text.slice(0, j).trim(), text.slice(j + 1).trim()];
    }
  }
  throw new YamlLiteError("expected 'key: value'", no);
}

/** Read a quoted scalar starting at `from`; returns the value and the index after the closing quote. */
function readQuoted(text: string, from: number, no: number): [string, number] {
  const quote = text[from];
  let out = "";
  let j = from + 1;
  while (j < text.length) {
    const c = text[j] as string;
    if (quote === "'") {
      if (c === "'") {
        if (text[j + 1] === "'") {
          out += "'";
          j += 2;
          continue;
        }
        return [out, j + 1];
      }
    } else if (c === "\\") {
      const [value, end] = readEscape(text, j + 1, no);
      out += value;
      j = end;
      continue;
    } else if (c === '"') {
      return [out, j + 1];
    }
    out += c;
    j++;
  }
  throw new YamlLiteError("unterminated quoted string", no);
}

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  "0": "\0",
  a: "\x07",
  b: "\b",
  t: "\t",
  "\t": "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: "\x1b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  N: "\x85",
  _: "\xa0",
  L: "\u2028",
  P: "\u2029",
};
const HEX_ESCAPES: Readonly<Record<string, number>> = { x: 2, u: 4, U: 8 };

/** Decode the double-quote escape whose letter is at `at`; returns it and the index after it. */
function readEscape(text: string, at: number, no: number): [string, number] {
  const c = text[at] ?? "";
  if (Object.hasOwn(SIMPLE_ESCAPES, c)) return [SIMPLE_ESCAPES[c] as string, at + 1];
  const width = Object.hasOwn(HEX_ESCAPES, c) ? HEX_ESCAPES[c] : undefined;
  if (width !== undefined) {
    const hex = text.slice(at + 1, at + 1 + width);
    const code = /^[0-9a-fA-F]+$/.test(hex) && hex.length === width ? Number.parseInt(hex, 16) : -1;
    if (code >= 0 && code <= 0x10ffff) return [String.fromCodePoint(code), at + 1 + width];
  }
  throw new YamlLiteError("unsupported escape sequence", no);
}

/**
 * Read the block scalar whose content starts at raw line `from`, under a header line at
 * `parentIndent`. Returns the value and the index of the first raw line after it.
 */
function readBlockScalar(
  raws: string[],
  from: number,
  parentIndent: number,
  style: string,
  indicators: string | undefined,
): [string, number] {
  const explicit = /[1-9]/.exec(indicators ?? "")?.[0];
  const chomp = indicators?.includes("-") ? "strip" : indicators?.includes("+") ? "keep" : "clip";
  let contentIndent = explicit !== undefined ? parentIndent + Number(explicit) : -1;
  const content: string[] = [];
  let i = from;
  for (; i < raws.length; i++) {
    const raw = raws[i] as string;
    if (raw.trim() === "") {
      content.push("");
      continue;
    }
    const indent = raw.length - raw.trimStart().length;
    if (contentIndent < 0) {
      if (indent <= parentIndent) break;
      contentIndent = indent;
    }
    if (indent < contentIndent) break;
    content.push(raw.slice(contentIndent));
  }
  // Trailing blank lines only matter for "keep" chomping.
  let trailing = 0;
  while (content.length > 0 && content[content.length - 1] === "") {
    content.pop();
    trailing++;
  }

  let out = "";
  let empty = 0;
  let started = false;
  let moreIndented = false;
  for (const line of content) {
    if (line === "") {
      empty++;
      continue;
    }
    if (style === "|") {
      out += "\n".repeat(started ? empty + 1 : empty);
    } else if (line.startsWith(" ") || line.startsWith("\t")) {
      moreIndented = true;
      out += "\n".repeat(started ? empty + 1 : empty);
    } else if (moreIndented) {
      moreIndented = false;
      out += "\n".repeat(empty + 1);
    } else if (empty === 0) {
      if (started) out += " ";
    } else {
      out += "\n".repeat(empty);
    }
    out += line;
    started = true;
    empty = 0;
  }
  if (chomp === "clip" && started) out += "\n";
  if (chomp === "keep") out += "\n".repeat(started ? trailing + 1 : trailing);
  return [out, i];
}

function parseInline(rest: string, no: number): YamlValue {
  if (rest.startsWith("{")) return parseFlowMap(rest, no);
  if (rest.startsWith("[")) return parseFlowSeq(rest, no);
  return parseScalar(rest, no);
}

function parseScalar(raw: string, no: number): YamlValue {
  const c = raw[0];
  if (c === "'" || c === '"') {
    const [value, end] = readQuoted(raw, 0, no);
    const after = raw.slice(end);
    // Only a `# comment` (preceded by whitespace) may follow the closing quote.
    if (after.trim() !== "" && !/^\s+#/.test(after)) {
      throw new YamlLiteError("trailing text after string", no);
    }
    return value;
  }
  if (c === "|" || c === ">") {
    throw new YamlLiteError("block scalars are only supported as block values", no);
  }
  if (c === "&" || c === "*" || c === "!") {
    throw new YamlLiteError("anchors, aliases and tags are not supported", no);
  }
  if (c === "{" || c === "[")
    throw new YamlLiteError("nested flow collections are not supported", no);
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw === "null" || raw === "~") return null;
  return raw;
}

/** Split flow content on commas outside quotes. Nested brackets are rejected. */
function splitFlow(inner: string, no: number): string[] {
  const parts: string[] = [];
  let cur = "";
  let j = 0;
  while (j < inner.length) {
    const c = inner[j] as string;
    if (c === "'" || c === '"') {
      const [, end] = readQuoted(inner, j, no);
      cur += inner.slice(j, end);
      j = end;
      continue;
    }
    if (c === "{" || c === "[") {
      throw new YamlLiteError("nested flow collections are not supported", no);
    }
    if (c === ",") {
      parts.push(cur.trim());
      cur = "";
    } else {
      cur += c;
    }
    j++;
  }
  if (cur.trim() !== "") parts.push(cur.trim());
  return parts;
}

function flowInner(text: string, open: string, close: string, no: number): string {
  if (!text.startsWith(open) || !text.endsWith(close) || text.length < 2) {
    throw new YamlLiteError(`malformed flow collection (expected ${open}...${close})`, no);
  }
  return text.slice(1, -1);
}

function parseFlowMap(text: string, no: number): YamlValue {
  const map: { [key: string]: YamlValue } = {};
  for (const part of splitFlow(flowInner(text, "{", "}", no), no)) {
    const [key, rest] = splitKeyValue(part, no);
    map[key] = rest === "" ? null : parseScalar(rest, no);
  }
  return map;
}

function parseFlowSeq(text: string, no: number): YamlValue {
  return splitFlow(flowInner(text, "[", "]", no), no).map((p) => parseScalar(p, no));
}
