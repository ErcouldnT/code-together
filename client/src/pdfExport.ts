import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { NumberPosition } from "./pdf";

/**
 * The document as a PDF, made in this browser with pdfmake.
 *
 * pdfmake lays the page out itself with fonts it carries (Roboto, which has
 * Turkish and Cyrillic), so the file comes out the same on every phone and
 * computer and on paper — the text stays real, selectable text, not a
 * picture of the page. It is loaded only when a PDF is asked for.
 */

type Attributes = Record<string, unknown>;
interface Op { insert?: unknown; attributes?: Attributes }
interface Segment { text?: string; image?: string; attributes: Attributes }
interface Line { segments: Segment[]; block: Attributes }

const A4_WIDTH = 595.28;
const MARGIN_X = 51; // 18mm
const MARGIN_Y = 57; // 20mm
const CONTENT_WIDTH = A4_WIDTH - 2 * MARGIN_X;
const HEADING_SIZES = [0, 22, 18, 15, 13, 12, 11];

function toLines(ops: Op[]): Line[] {
  const lines: Line[] = [];
  let current: Segment[] = [];
  const close = (block: Attributes) => {
    lines.push({ segments: current, block });
    current = [];
  };
  for (const op of ops) {
    const attributes = op.attributes ?? {};
    if (typeof op.insert !== "string") {
      const embed = op.insert as { image?: unknown; divider?: unknown } | undefined;
      if (typeof embed?.image === "string") current.push({ image: embed.image, attributes });
      if (embed?.divider) {
        if (current.length > 0) close({});
        lines.push({ segments: [], block: { divider: true } });
      }
      continue;
    }
    const parts = op.insert.split("\n");
    parts.forEach((part, index) => {
      if (part) current.push({ text: part, attributes });
      if (index < parts.length - 1) close(attributes);
    });
  }
  if (current.length > 0) close({});
  return lines;
}

/** Any picture, as a JPEG or PNG data URL pdfmake can embed, or null if it will not load. */
function loadImage(src: string): Promise<{ data: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(null);
      ctx.drawImage(img, 0, 0);
      const png = /\.png($|\?)/i.test(src);
      resolve({ data: canvas.toDataURL(png ? "image/png" : "image/jpeg", 0.9), width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function inline(segment: Segment): Content {
  const a = segment.attributes;
  const decoration = [a.underline && "underline", a.strike && "lineThrough"].filter(Boolean) as ("underline" | "lineThrough")[];
  return {
    text: segment.text ?? "",
    bold: Boolean(a.bold),
    italics: Boolean(a.italic),
    decoration: decoration.length === 1 ? decoration[0] : decoration.length > 1 ? decoration : undefined,
    color: typeof a.color === "string" ? a.color : typeof a.link === "string" ? "#1a66cc" : undefined,
    background: typeof a.background === "string" ? a.background : undefined,
    link: typeof a.link === "string" ? new URL(a.link, location.origin).href : undefined,
    fontSize: a.script ? 7 : undefined,
    sup: a.script === "super" || undefined,
    sub: a.script === "sub" || undefined,
  } as Content;
}

async function paragraph(line: Line, images: Map<string, Awaited<ReturnType<typeof loadImage>>>): Promise<Content> {
  const pictures = line.segments.filter((s) => s.image !== undefined);
  const texts = line.segments.filter((s) => s.image === undefined);
  const header = Number(line.block.header);
  const align = typeof line.block.align === "string" ? line.block.align as "center" | "right" | "justify" : undefined;
  const parts: Content[] = [];
  if (texts.length > 0 || pictures.length === 0) {
    parts.push({
      text: texts.length > 0 ? texts.map(inline) : " ",
      fontSize: header >= 1 && header <= 6 ? HEADING_SIZES[header] : undefined,
      bold: header >= 1 && header <= 6 ? true : undefined,
      alignment: align,
      margin: header ? [0, 8, 0, 4] : [0, 0, 0, 4],
    } as Content);
  }
  for (const picture of pictures) {
    const loaded = images.get(picture.image!);
    if (!loaded) continue;
    parts.push({ image: loaded.data, width: Math.min(CONTENT_WIDTH, loaded.width * 0.75), alignment: align ?? "left", margin: [0, 4, 0, 8] } as Content);
  }
  return parts.length === 1 ? parts[0]! : { stack: parts };
}

function numbering(position: NumberPosition, edge: "header" | "footer") {
  if (position === "none" || !position.startsWith(edge === "header" ? "top" : "bottom")) return undefined;
  const alignment = position.split("-")[1] as "left" | "center" | "right";
  return (page: number, pages: number): Content => ({
    text: `${page} / ${pages}`,
    alignment,
    fontSize: 8,
    color: "#666",
    margin: [MARGIN_X, edge === "header" ? 24 : 20, MARGIN_X, 0],
  });
}

export async function buildPdf(title: string, ops: Op[], numbers: NumberPosition): Promise<Blob> {
  const [{ default: pdfMake }, { default: vfs }] = await Promise.all([
    import("pdfmake/build/pdfmake"),
    import("pdfmake/build/vfs_fonts"),
  ]);
  pdfMake.addVirtualFileSystem(vfs);

  const lines = toLines(ops);
  const sources = [...new Set(lines.flatMap((l) => l.segments.flatMap((s) => (s.image ? [s.image] : []))))];
  const images = new Map(await Promise.all(sources.map(async (src) => [src, await loadImage(src)] as const)));

  const content: Content[] = [];
  let list: { ordered: boolean; items: Content[] } | null = null;
  const endList = () => {
    if (list) content.push(list.ordered ? { ol: list.items, margin: [0, 0, 0, 4] } : { ul: list.items, margin: [0, 0, 0, 4] });
    list = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const block = line.block;

    if (typeof block.table === "string") {
      endList();
      const rows: Line[][] = [];
      let rowId: unknown;
      while (i < lines.length && typeof lines[i]!.block.table === "string") {
        if (lines[i]!.block.table !== rowId) {
          rows.push([]);
          rowId = lines[i]!.block.table;
        }
        rows[rows.length - 1]!.push(lines[i]!);
        i++;
      }
      i--;
      const width = Math.max(...rows.map((r) => r.length));
      const body = await Promise.all(rows.map((row) => Promise.all(
        Array.from({ length: width }, (_, c) => (row[c] ? paragraph(row[c]!, images) : Promise.resolve({ text: "" } as Content))),
      )));
      content.push({ table: { widths: Array(width).fill("*"), body, dontBreakRows: true }, margin: [0, 4, 0, 8] } as Content);
      continue;
    }

    if (block.list) {
      const ordered = block.list === "ordered";
      if (!list || list.ordered !== ordered) {
        endList();
        list = { ordered, items: [] };
      }
      const item = await paragraph(line, images);
      const check = block.list === "checked" ? "☑ " : block.list === "unchecked" ? "☐ " : "";
      (list as { items: Content[] }).items.push(check ? { text: [check, ...line.segments.map(inline)] } as Content : item);
      continue;
    }
    endList();

    if (block.divider) {
      content.push({ canvas: [{ type: "line", x1: 0, y1: 4, x2: CONTENT_WIDTH, y2: 4, lineWidth: 0.5, lineColor: "#999" }], margin: [0, 4, 0, 8] } as Content);
    }
    else if (block["code-block"]) {
      content.push({ text: line.segments.map((s) => s.text ?? "").join("") || " ", fontSize: 9, preserveLeadingSpaces: true, background: "#f0f0f0", margin: [0, 0, 0, 1] } as Content);
    }
    else if (block.blockquote) {
      content.push({ table: { widths: ["*"], body: [[await paragraph(line, images)]] }, layout: { hLineWidth: () => 0, vLineWidth: (x: number) => (x === 0 ? 3 : 0), vLineColor: () => "#ccc", paddingLeft: () => 10 }, margin: [0, 0, 0, 4] } as Content);
    }
    else {
      content.push(await paragraph(line, images));
    }
  }
  endList();

  const definition: TDocumentDefinitions = {
    pageSize: "A4",
    pageMargins: [MARGIN_X, MARGIN_Y, MARGIN_X, MARGIN_Y],
    info: { title },
    content,
    defaultStyle: { font: "Roboto", fontSize: 11, lineHeight: 1.3 },
    header: numbering(numbers, "header"),
    footer: numbering(numbers, "footer"),
  };
  return pdfMake.createPdf(definition).getBlob();
}
