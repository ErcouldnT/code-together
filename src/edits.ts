import express, { type Router } from "express";
import * as Y from "yjs";
import { TEXT_KEY } from "../shared/ydoc.js";
import { allowed } from "./access.js";
import { storedContents } from "./documents.js";
import { originOf } from "./geo.js";
import { joinRoom, leaveRoom, noteEdit, peekRoom, ROOM_ID, whenSaved } from "./rooms.js";

export interface TextEdit {
  /** Text that must occur exactly once in the document. */
  find: string;
  /** What takes its place; empty deletes it. */
  replace: string;
}

/** Stands in for an image or other embed, which takes one position in the text. */
const EMBED = "￼";

/** The document as a string whose indexes match Y.Text positions. */
export function plainText(text: Y.Text): string {
  return (text.toDelta() as { insert: unknown }[])
    .map((op) => (typeof op.insert === "string" ? op.insert : EMBED))
    .join("");
}

export type EditResult = { ok: true } | { ok: false; index: number; reason: "not-found" | "ambiguous" | "empty" };

/**
 * Applies find-and-replace edits to the document's text, all or none.
 *
 * Each `find` is matched against the text as it stands after the edits before
 * it, and must occur exactly once: a second match would mean guessing which
 * one was meant. Nothing changes until every edit has been checked.
 */
export function applyEdits(doc: Y.Doc, edits: TextEdit[], origin?: unknown): EditResult {
  const text = doc.getText(TEXT_KEY);
  let current = plainText(text);
  const steps: { at: number; remove: number; insert: string }[] = [];

  for (const [index, edit] of edits.entries()) {
    if (!edit.find) return { ok: false, index, reason: "empty" };
    const at = current.indexOf(edit.find);
    if (at < 0) return { ok: false, index, reason: "not-found" };
    if (current.indexOf(edit.find, at + 1) >= 0) return { ok: false, index, reason: "ambiguous" };
    steps.push({ at, remove: edit.find.length, insert: edit.replace });
    current = current.slice(0, at) + edit.replace + current.slice(at + edit.find.length);
  }

  doc.transact(() => {
    for (const step of steps) {
      text.delete(step.at, step.remove);
      if (step.insert) text.insert(step.at, step.insert);
    }
  }, origin);
  return { ok: true };
}

function isEdit(value: unknown): value is TextEdit {
  const v = value as TextEdit | null;
  return typeof v?.find === "string" && typeof v?.replace === "string";
}

/**
 * `POST /api/documents/:id/edits` — change a document without a browser, for
 * scripts and agents (see scripts/together.ts). The same access rules as the
 * editor apply. The change goes through the live room, so anyone with the
 * document open sees it arrive like a collaborator's typing, and it is on
 * disk before the answer comes back.
 */
export function editRoutes(broadcast: (id: string, update: Uint8Array) => void): Router {
  const router = express.Router();

  // The text exactly as edits see it, so a script can pick what to change.
  router.get("/api/documents/:id/text", (req, res) => {
    const id = req.params.id;
    if (!ROOM_ID.test(id)) {
      res.status(400).json({ error: "bad-id" });
      return;
    }
    if (!allowed(req, res, id, "read")) return;
    const live = peekRoom(id);
    if (live) {
      res.type("text/plain; charset=utf-8").send(plainText(live.doc.getText(TEXT_KEY)));
      return;
    }
    if (!storedContents(id)) {
      res.sendStatus(404);
      return;
    }
    const member = `api:${crypto.randomUUID()}`;
    const room = joinRoom(id, member);
    const body = plainText(room.doc.getText(TEXT_KEY));
    leaveRoom(id, member);
    res.type("text/plain; charset=utf-8").send(body);
  });

  router.post("/api/documents/:id/edits", express.json({ limit: "256kb" }), (req, res) => {
    const id = req.params.id;
    if (!ROOM_ID.test(id)) {
      res.status(400).json({ error: "bad-id" });
      return;
    }
    if (!allowed(req, res, id, "write")) return;
    const edits = (req.body as { edits?: unknown } | undefined)?.edits;
    if (!Array.isArray(edits) || edits.length === 0 || edits.length > 100 || !edits.every(isEdit)) {
      res.status(400).json({ error: "bad-edits" });
      return;
    }
    if (!peekRoom(id) && !storedContents(id)) {
      res.sendStatus(404);
      return;
    }

    const member = `api:${crypto.randomUUID()}`;
    const origin = originOf(req.headers, req.socket.remoteAddress);
    const room = joinRoom(id, member, origin);
    const updates: Uint8Array[] = [];
    const collect = (update: Uint8Array, by: unknown) => {
      if (by === member) updates.push(update);
    };
    room.doc.on("update", collect);
    let result: EditResult;
    try {
      result = applyEdits(room.doc, edits, member);
    }
    finally {
      room.doc.off("update", collect);
    }

    if (!result.ok) {
      leaveRoom(id, member);
      res.status(409).json({ error: result.reason, index: result.index });
      return;
    }

    for (const update of updates) broadcast(id, update);
    noteEdit(room, origin);
    whenSaved(room, () => {
      leaveRoom(id, member);
      res.json({ ok: true, applied: edits.length });
    });
  });

  return router;
}
