/** Where page numbers go on the PDF export, remembered in this browser. */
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

export function pdfUrl(documentId: string, numbers: NumberPosition): string {
  return `/api/documents/${documentId}/export?format=pdf&numbers=${numbers}`;
}

/**
 * Hands the PDF to the phone's share sheet (WhatsApp, Mail, Files…) where
 * there is one; elsewhere it downloads. Same file either way.
 */
export async function sharePdf(documentId: string, title: string, numbers: NumberPosition): Promise<void> {
  const url = pdfUrl(documentId, numbers);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`pdf ${response.status}`);
  const name = `${(title || documentId).replace(/[\\/:*?"<>|]+/g, "").slice(0, 60) || documentId}.pdf`;
  const file = new File([await response.blob()], name, { type: "application/pdf" });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: title || documentId }).catch(() => {});
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
