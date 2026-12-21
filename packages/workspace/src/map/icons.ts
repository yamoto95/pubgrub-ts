import type { MapNode } from "./model.js";

export type HttpGet = (
  url: string,
) => Promise<{ status: number; contentType: string | null; body: Uint8Array } | null>;

const CONCURRENCY = 8;
const MAX_ICON_BYTES = 65536;
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/** GitHub owner of a package.json `repository` value, or null. Owner is strictly validated. */
export function githubOwnerFromRepository(repository: unknown): string | null {
  let raw: unknown = repository;
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    raw = (raw as { url?: unknown }).url;
  }
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/^git\+/, "");
  const m =
    /^(?:https?|git|ssh):\/\/(?:[^@/]+@)?github\.com\/([^/]+)\/[^/]+/.exec(s) ??
    /^git@github\.com:([^/]+)\/[^/]+/.exec(s) ??
    /^github:([^/]+)\/[^/]+/.exec(s) ??
    /^([^/:@\s]+)\/[^/:@\s]+$/.exec(s);
  const owner = m?.[1];
  return owner !== undefined && OWNER_RE.test(owner) ? owner : null;
}

function startsWith(body: Uint8Array, magic: (number | null)[]): boolean {
  return body.length >= magic.length && magic.every((b, i) => b === null || body[i] === b);
}

const FORMATS: { mime: string; magic: (number | null)[] }[] = [
  { mime: "image/png", magic: [0x89, 0x50, 0x4e, 0x47] },
  { mime: "image/jpeg", magic: [0xff, 0xd8, 0xff] },
  { mime: "image/gif", magic: [0x47, 0x49, 0x46, 0x38] },
  {
    mime: "image/webp",
    magic: [0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50],
  },
];

function toDataUri(res: { status: number; contentType: string | null; body: Uint8Array }) {
  if (res.status !== 200 || res.contentType === null) return null;
  const declared = res.contentType.split(";")[0]?.trim().toLowerCase();
  const format = FORMATS.find((f) => f.mime === declared);
  if (format === undefined || res.body.length > MAX_ICON_BYTES) return null;
  if (!startsWith(res.body, format.magic)) return null;
  return `data:${format.mime};base64,${Buffer.from(res.body).toString("base64")}`;
}

async function pool<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await run(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
}

async function safeGet(get: HttpGet, url: string) {
  try {
    return await get(url);
  } catch {
    return null;
  }
}

export async function fetchIcons(
  nodes: Record<string, MapNode>,
  get: HttpGet,
): Promise<{ nodes: Record<string, MapNode>; icons: Record<string, string> }> {
  const outNodes: Record<string, MapNode> = Object.create(null);
  const icons: Record<string, string> = Object.create(null);
  const ownerByKey = new Map<string, string>();
  const unique = new Map<string, MapNode>();
  const nodeKeys: [string, string][] = [];
  for (const [key, n] of Object.entries(nodes)) {
    outNodes[key] = { ...n };
    if (n.source !== "npm") continue;
    if (n.name === "." || n.name === ".." || n.version === "." || n.version === "..") continue;
    const mk = `${n.name}\0${n.version}`;
    unique.set(mk, n);
    nodeKeys.push([key, mk]);
  }

  await pool([...unique], async ([mk, n]) => {
    const url = `https://registry.npmjs.org/${encodeURIComponent(n.name).replace("%40", "@")}/${encodeURIComponent(n.version)}`;
    const res = await safeGet(get, url);
    if (res === null || res.status !== 200) return;
    let owner: string | null = null;
    try {
      const manifest: unknown = JSON.parse(new TextDecoder().decode(res.body));
      if (typeof manifest === "object" && manifest !== null) {
        owner = githubOwnerFromRepository((manifest as { repository?: unknown }).repository);
      }
    } catch {
      return;
    }
    if (owner !== null) ownerByKey.set(mk, owner);
  });

  const fetched = new Map<string, string>();
  await pool([...new Set(ownerByKey.values())].sort(), async (owner) => {
    const res = await safeGet(get, `https://avatars.githubusercontent.com/${owner}?s=64`);
    const uri = res === null ? null : toDataUri(res);
    if (uri !== null) fetched.set(owner, uri);
  });
  for (const owner of [...fetched.keys()].sort()) icons[owner] = fetched.get(owner) as string;

  for (const [key, mk] of nodeKeys) {
    const owner = ownerByKey.get(mk);
    const n = outNodes[key];
    if (n !== undefined && owner !== undefined) n.iconOwner = owner;
  }
  return { nodes: outNodes, icons };
}
