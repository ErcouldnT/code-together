import puppeteer, { type Browser } from "puppeteer-core";

/**
 * Documents as PDF, rendered by one headless Chromium on the server.
 *
 * Printing from the browser gives a different page on every phone and
 * desktop: different fonts, margins, page breaks. Rendering here, from the
 * same HTML with the same fonts, makes the file identical wherever it is
 * downloaded and whatever it is printed on.
 *
 * One browser, one page at a time, closed after a minute idle: this runs on
 * a Raspberry Pi, and a PDF is an occasional thing.
 */

const EXECUTABLE = process.env.CHROMIUM_PATH ?? "/usr/bin/chromium";
const IDLE_MS = 60_000;

export const PAGE_NUMBER_POSITIONS = ["none", "bottom-center", "bottom-right", "bottom-left", "top-right", "top-left", "top-center"] as const;
export type PageNumberPosition = (typeof PAGE_NUMBER_POSITIONS)[number];

let browser: Promise<Browser> | null = null;
let idle: NodeJS.Timeout | null = null;
let queue: Promise<unknown> = Promise.resolve();

function launch(): Promise<Browser> {
  browser ??= puppeteer.launch({
    executablePath: EXECUTABLE,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-zygote"],
  }).catch((error: unknown) => {
    browser = null;
    throw error;
  });
  return browser;
}

function closeSoon(): void {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => {
    const open = browser;
    browser = null;
    void open?.then((b) => b.close()).catch(() => {});
  }, IDLE_MS);
  idle.unref();
}

function numberTemplate(position: PageNumberPosition, edge: "top" | "bottom"): string {
  if (position === "none" || !position.startsWith(edge)) return "<span></span>";
  const align = position.split("-")[1];
  return `<div style="width:100%;font-size:9px;color:#666;padding:0 14mm;text-align:${align};font-family:sans-serif"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`;
}

/**
 * Renders a full HTML document to an A4 PDF. `base` is where relative links
 * such as /uploads/… resolve, normally this server itself.
 */
export function renderPdf(html: string, base: string, numbers: PageNumberPosition): Promise<Uint8Array> {
  const job = queue.then(async () => {
    const page = await (await launch()).newPage();
    try {
      // Nothing but this server: a document cannot make the renderer fetch
      // arbitrary addresses on the server's network.
      await page.setRequestInterception(true);
      page.on("request", (request) => {
        const url = request.url();
        if (url.startsWith(base) || url.startsWith("data:") || url === "about:blank") void request.continue();
        else void request.abort();
      });
      // Relative addresses (/uploads/…) resolve against this server.
      const withBase = html.replace("<head>", `<head>\n<base href="${base}/">`);
      await page.setContent(withBase, { waitUntil: "load", timeout: 30_000 });
      // Pictures that were still arriving when "load" fired.
      await page.evaluate(`Promise.all(Array.from(document.images, (img) =>
        img.complete ? null : new Promise((done) => { img.onload = img.onerror = done; })))`);
      return await page.pdf({
        format: "A4",
        printBackground: true,
        margin: { top: "20mm", bottom: "20mm", left: "18mm", right: "18mm" },
        displayHeaderFooter: numbers !== "none",
        headerTemplate: numberTemplate(numbers, "top"),
        footerTemplate: numberTemplate(numbers, "bottom"),
      });
    }
    finally {
      await page.close().catch(() => {});
      closeSoon();
    }
  });
  queue = job.catch(() => {});
  return job;
}
