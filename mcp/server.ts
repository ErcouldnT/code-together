/**
 * MCP server for code-together: lets Claude Code (or any MCP client) read a
 * document and change it — the change arrives in open tabs like a
 * collaborator's typing.
 *
 *   claude mcp add together -s user -- npx --prefix ~/code-together/mcp tsx ~/code-together/mcp/server.ts
 *
 * TOGETHER_URL picks the server (default https://together.erkut.dev).
 * Locked documents need their access cookie in TOGETHER_COOKIE.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE = (process.env.TOGETHER_URL ?? "https://together.erkut.dev").replace(/\/$/, "");
const headers: Record<string, string> = process.env.TOGETHER_COOKIE ? { cookie: process.env.TOGETHER_COOKIE } : {};

const docUrl = (doc: string, path: string) => `${BASE}/api/documents/${encodeURIComponent(doc)}/${path}`;

async function plain(doc: string): Promise<string> {
  const res = await fetch(docUrl(doc, "text"), { headers });
  if (!res.ok) throw new Error(`reading ${doc} failed: ${res.status}`);
  return res.text();
}

async function edit(doc: string, edits: { find: string; replace: string }[]): Promise<string> {
  const res = await fetch(docUrl(doc, "edits"), {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ edits }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`editing ${doc} failed: ${res.status} ${body}`);
  return body;
}

/** The paragraph starting with `start`, plus the blank line after it if any. */
function paragraphFind(all: string, start: string): string {
  const lines = all.split("\n");
  const hits = lines.flatMap((line, i) => (line.trim().startsWith(start.trim()) ? [i] : []));
  if (hits.length !== 1) throw new Error(`"${start}" starts ${hits.length} paragraphs; it must start exactly one`);
  const i = hits[0]!;
  const blankAfter = lines[i + 1] === "" && i + 2 < lines.length;
  return blankAfter ? `${lines[i]}\n\n` : `${lines[i]}\n`;
}

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

const server = new McpServer({ name: "together", version: "1.0.0" });

server.tool(
  "read_document",
  "Read a code-together document (together.erkut.dev/<doc>) as plain text, one numbered line per paragraph. Images show as ￼.",
  { doc: z.string().describe("document id, the path after together.erkut.dev/") },
  async ({ doc }) => text((await plain(doc)).split("\n").map((line, i) => `${String(i).padStart(3)}  ${line}`).join("\n")),
);

server.tool(
  "read_markdown",
  "Read a code-together document as Markdown, with headings, lists and image links.",
  { doc: z.string() },
  async ({ doc }) => {
    const res = await fetch(docUrl(doc, "export?format=md"), { headers });
    if (!res.ok) throw new Error(`export failed: ${res.status}`);
    return text(await res.text());
  },
);

server.tool(
  "edit_document",
  "Find-and-replace edits on a document, applied in order, all or none. Each `find` must occur exactly once in the text as read_document shows it (without the line numbers). An empty `replace` deletes.",
  { doc: z.string(), edits: z.array(z.object({ find: z.string().min(1), replace: z.string() })).min(1).max(100) },
  async ({ doc, edits }) => text(await edit(doc, edits)),
);

server.tool(
  "remove_paragraphs",
  "Delete whole paragraphs, each named by the start of its text (must match exactly one paragraph). Removes the blank line after each too.",
  { doc: z.string(), starts: z.array(z.string().min(3)).min(1).max(100) },
  async ({ doc, starts }) => {
    const all = await plain(doc);
    return text(await edit(doc, starts.map((start) => ({ find: paragraphFind(all, start), replace: "" }))));
  },
);

await server.connect(new StdioServerTransport());
