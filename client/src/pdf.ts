import { buildPdf } from "./pdfExport";

/** Where page numbers go on the PDF, remembered in this browser. */
export const NUMBER_POSITIONS = ["none", "bottom-center", "bottom-right", "bottom-left", "top-right", "top-left", "top-center"] as const;
export type NumberPosition = (typeof NUMBER_POSITIONS)[number];

const KEY = "code-together:page-numbers";

export function savedNumbers(): NumberPosition {
  try {
    const value = localStorage.getItem(KEY);
    return NUMBER_POSITIONS.includes(value as NumberPosition) ? value as NumberPosition : "bottom-center";
  }
  catch {
    return "bottom-center";
  }
}

export function saveNumbers(value: NumberPosition): void {
  try {
    localStorage.setItem(KEY, value);
  }
  catch {}
}

export interface PdfSource {
  title: string;
  ops: { insert?: unknown; attributes?: Record<string, unknown> }[];
}

function fileName(title: string, fallback: string): string {
  return `${title.replace(/[\\/:*?"<>|]+/g, "").trim().slice(0, 60) || fallback}.pdf`;
}

/**
 * Makes the PDF here in the browser and saves it — or, with `share` and a
 * share sheet available (phones), hands it to WhatsApp, Mail, Files and so on.
 */
export async function exportPdf(documentId: string, source: PdfSource, numbers: NumberPosition, share: boolean): Promise<void> {
  const blob = await buildPdf(source.title || documentId, source.ops, numbers);
  const file = new File([blob], fileName(source.title, documentId), { type: "application/pdf" });
  if (share && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: source.title || documentId }).catch(() => {});
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
