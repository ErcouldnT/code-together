import type { DeltaOp } from "../shared/events.js";

/**
 * Turning a document into something you can take away: HTML or Markdown.
 *
 * Both come out of one pass, because the hard part is the same for both and
 * doing it twice is doing it wrong twice.
 *
 * The hard part is that a Quill delta does not describe lines. It is a flat
 * run of inserts, and a line's *block* formatting — heading, list, quote,
 * alignment — is carried by the attributes of the newline character that ends
 * it, not by the text before it. So `[{insert: "Title"}, {insert: "\n",
 * attributes: {header: 1}}]` is one h1, and the attribute arrives after the
 * content it applies to. Reading it any other way produces output that looks
 * right on simple documents and quietly loses formatting on real ones.
 */

export interface Segment {
  /** the text, or the embed if this is a picture */
  text?: string;
  image?: string;
  attributes: Record<string, unknown>;
}

export interface Line {
  segments: Segment[];
  /** heading, list, blockquote, code-block, align, indent — or divider, a rule */
  block: Record<string, unknown>;
}

/** Split a delta into lines, moving each newline's attributes onto its line. */
export function toLines(ops: DeltaOp[]): Line[] {
  const lines: Line[] = [];
  let current: Segment[] = [];

  const close = (block: Record<string, unknown>) => {
    lines.push({ segments: current, block });
    current = [];
  };

  for (const op of ops) {
    const attributes = op.attributes ?? {};
    if (typeof op.insert !== "string") {
      const embed = op.insert as { image?: unknown; divider?: unknown } | undefined;
      if (typeof embed?.image === "string") current.push({ image: embed.image, attributes });
      // A rule is a block of its own: whatever was on the line before it is
      // a line, and the rule is the next one.
      if (embed?.divider) {
        if (current.length > 0) close({});
        lines.push({ segments: [], block: { divider: true } });
      }
      continue;
    }

    const parts = op.insert.split("\n");
    parts.forEach((part, index) => {
      if (part) current.push({ text: part, attributes });
      // every part but the last was followed by a newline in the source
      if (index < parts.length - 1) close(attributes);
    });
  }

  // Trailing content with no closing newline. Quill always ends a document
  // with one, but a delta that arrived from somewhere else might not.
  if (current.length > 0) close({});
  return lines;
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\"": "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/** Only addresses we would have written ourselves, or a plain http(s) link. */
function safeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.startsWith("/uploads/")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? value : null;
  }
  catch {
    return null;
  }
}

function inlineHtml(segment: Segment): string {
  if (segment.image !== undefined) {
    const src = safeUrl(segment.image);
    return src ? `<img src="${escapeHtml(src)}">` : "";
  }

  let html = escapeHtml(segment.text ?? "");
  const a = segment.attributes;

  if (a.bold) html = `<strong>${html}</strong>`;
  if (a.italic) html = `<em>${html}</em>`;
  if (a.underline) html = `<u>${html}</u>`;
  if (a.strike) html = `<s>${html}</s>`;
  if (a.code) html = `<code>${html}</code>`;
  if (a.script === "sub") html = `<sub>${html}</sub>`;
  if (a.script === "super") html = `<sup>${html}</sup>`;

  const styles: string[] = [];
  if (typeof a.color === "string") styles.push(`color:${cssValue(a.color)}`);
  if (typeof a.background === "string") styles.push(`background-color:${cssValue(a.background)}`);
  if (typeof a.font === "string") styles.push(`font-family:${cssValue(a.font)}`);
  if (styles.length > 0) html = `<span style="${escapeHtml(styles.join(";"))}">${html}</span>`;

  const href = safeUrl(a.link);
  if (href) html = `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${html}</a>`;
  return html;
}

/**
 * Colours and font names come out of a document other people can edit, and
 * they land inside a `style` attribute. Anything that is not a plain CSS
 * identifier or colour is dropped rather than escaped: `url(...)` and
 * `expression(...)` have no business here, and there is no legitimate value
 * this rejects.
 */
function cssValue(value: string): string {
  return /^[#a-zA-Z0-9(),.%\s-]+$/.test(value) ? value.trim() : "inherit";
}

/** A task list item's state — true when ticked — or null for any other line. */
function taskState(list: unknown): boolean | null {
  if (list === "checked") return true;
  if (list === "unchecked") return false;
  return null;
}

function blockTag(block: Record<string, unknown>): string {
  const header = Number(block.header);
  if (Number.isInteger(header) && header >= 1 && header <= 6) return `h${header}`;
  if (block.divider) return "hr";
  if (block.blockquote) return "blockquote";
  if (block["code-block"]) return "pre";
  if (block.list) return "li";
  return "p";
}

/**
 * A run of table cells starting at `start`, grouped into rows. Quill keeps a
 * table as one line per cell, each carrying its row's id as the `table`
 * format, so a row is consecutive cells with the same id.
 */
export function tableRows(lines: Line[], start: number): { rows: Line[][]; end: number } {
  const rows: Line[][] = [];
  let end = start;
  let rowId: unknown;
  while (end < lines.length && typeof lines[end]!.block.table === "string") {
    const line = lines[end]!;
    if (line.block.table !== rowId) {
      rows.push([]);
      rowId = line.block.table;
    }
    rows[rows.length - 1]!.push(line);
    end++;
  }
  return { rows, end };
}

export function toHtml(ops: DeltaOp[]): string {
  const out: string[] = [];
  /** open list tags, outermost first — one entry per indent level */
  let open: string[] = [];

  const closeLists = (downTo: number) => {
    while (open.length > downTo) out.push(`</${open.pop()}>`);
  };

  const lines = toLines(ops);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (typeof line.block.table === "string") {
      closeLists(0);
      const rows = tableRows(lines, i);
      out.push("<table>");
      for (const row of rows.rows) {
        out.push(`<tr>${row.map((cell) => `<td>${cell.segments.map(inlineHtml).join("")}</td>`).join("")}</tr>`);
      }
      out.push("</table>");
      i = rows.end - 1;
      continue;
    }
    const tag = blockTag(line.block);
    const content = line.segments.map(inlineHtml).join("");

    if (tag === "li") {
      const wanted = line.block.list === "ordered" ? "ol" : "ul";
      const depth = Math.max(0, Number(line.block.indent) || 0);
      // A shallower line closes the deeper lists; a change of kind at the same
      // depth closes and reopens, so an ordered list never swallows a bulleted
      // one that happens to sit at the same indent.
      closeLists(depth + 1);
      if (open.length === depth + 1 && open[depth] !== wanted) closeLists(depth);
      while (open.length < depth + 1) {
        out.push(`<${wanted}>`);
        open.push(wanted);
      }
      const task = taskState(line.block.list);
      const box = task === null ? "" : `<input type="checkbox" disabled${task ? " checked" : ""}> `;
      out.push(`<li>${box}${content}</li>`);
      continue;
    }

    closeLists(0);
    const align = typeof line.block.align === "string" ? cssValue(line.block.align) : null;
    const style = align ? ` style="text-align:${escapeHtml(align)}"` : "";
    if (tag === "hr") out.push("<hr>");
    else out.push(tag === "pre" ? `<pre>${content}</pre>` : `<${tag}${style}>${content}</${tag}>`);
  }

  closeLists(0);
  open = [];
  return out.join("\n");
}

/** Wrap the body so the file opens as a document rather than a fragment. */
export function toHtmlDocument(title: string, ops: DeltaOp[], options: { print?: boolean } = {}): string {
  // On paper the page sets the width and the margins; on screen a column reads better.
  const body = options.print
    ? "body { margin: 0; font: 11pt/1.5 'DejaVu Serif', Georgia, serif; }"
    : "body { margin: 0 auto; max-width: 40rem; padding: 2rem 1rem; font: 16px/1.6 Georgia, serif; }";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${body}
img { max-width: 100%; break-inside: avoid; }
tr { break-inside: avoid; }
h1, h2, h3, h4 { break-after: avoid; }
pre { background: #f0f0f0; border-radius: 3px; padding: 0.75rem; overflow-x: auto; }
blockquote { border-left: 4px solid #ccc; margin-left: 0; padding-left: 1rem; }
li:has(> input[type="checkbox"]) { list-style: none; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
td { border: 1px solid #999; padding: 0.3em 0.5em; vertical-align: top; }
</style>
</head>
<body>
${toHtml(ops)}
</body>
</html>
`;
}

/**
 * Markdown escaping, kept deliberately narrow.
 *
 * Only the characters that would start a construct where they sit: a leading
 * `#` or `-` turns a line into a heading or a bullet, and `*`, `_`, `[` and
 * backticks change meaning anywhere. Escaping more than that produces files
 * full of backslashes, which is its own kind of wrong output.
 */
function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_[\]])/g, "\\$1").replace(/^(\s*)([#>-])/, "$1\\$2");
}

function inlineMarkdown(segment: Segment): string {
  if (segment.image !== undefined) {
    const src = safeUrl(segment.image);
    return src ? `![](${src})` : "";
  }

  const a = segment.attributes;
  let text = escapeMarkdown(segment.text ?? "");
  if (!text) return "";

  if (a.code) text = `\`${segment.text}\``;
  if (a.bold) text = `**${text}**`;
  if (a.italic) text = `_${text}_`;
  if (a.strike) text = `~~${text}~~`;

  const href = safeUrl(a.link);
  return href ? `[${text}](${href})` : text;
}

/**
 * The info string a code block's fence gets. The editor stores the language
 * someone chose ("python"), or nothing to say it should be guessed — which
 * arrives as `true` from older documents and as "plain" from the picker's
 * "Auto". Only a real choice is written; a word that is not one is dropped
 * rather than escaped, since it lands right after the backticks.
 */
function fenceLanguage(value: unknown): string {
  if (typeof value !== "string" || value === "plain" || value === "text") return "";
  return /^[a-z0-9+#-]{1,20}$/.test(value) ? value : "";
}

export function toMarkdown(ops: DeltaOp[]): string {
  const out: string[] = [];
  let inCodeBlock = false;
  let fence = "";

  const endCode = () => {
    if (inCodeBlock) {
      out.push("```");
      inCodeBlock = false;
    }
  };

  const lines = toLines(ops);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const block = line.block;
    if (typeof block.table === "string") {
      endCode();
      const { rows, end } = tableRows(lines, i);
      const width = Math.max(...rows.map((row) => row.length));
      const cell = (l: Line | undefined) => (l?.segments.map(inlineMarkdown).join("") ?? "").replace(/\|/g, "\\|");
      rows.forEach((row, r) => {
        out.push(`| ${Array.from({ length: width }, (_, c) => cell(row[c])).join(" | ")} |`);
        if (r === 0) out.push(`|${" --- |".repeat(width)}`);
      });
      i = end - 1;
      continue;
    }
    // Inside a fence the text is code, so none of the inline marks apply.
    const raw = line.segments.map((s) => s.text ?? "").join("");
    const content = line.segments.map(inlineMarkdown).join("");

    if (block["code-block"]) {
      const language = fenceLanguage(block["code-block"]);
      // Two blocks in different languages, one under the other, are two fences.
      if (inCodeBlock && language !== fence) endCode();
      if (!inCodeBlock) {
        out.push(`\`\`\`${language}`);
        inCodeBlock = true;
        fence = language;
      }
      out.push(raw);
      continue;
    }
    endCode();

    const header = Number(block.header);
    const indent = "  ".repeat(Math.max(0, Number(block.indent) || 0));

    if (block.divider) out.push("---");
    else if (Number.isInteger(header) && header >= 1 && header <= 6) out.push(`${"#".repeat(header)} ${content}`);
    else if (block.blockquote) out.push(`> ${content}`);
    else if (block.list === "ordered") out.push(`${indent}1. ${content}`);
    else if (taskState(block.list) !== null) out.push(`${indent}- [${taskState(block.list) ? "x" : " "}] ${content}`);
    else if (block.list) out.push(`${indent}- ${content}`);
    else out.push(content);
  }

  endCode();
  // Markdown needs a blank line between blocks, but not inside a list or a
  // fence, where one would break the construct.
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}
