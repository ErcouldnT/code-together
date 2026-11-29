import { eq } from "drizzle-orm";
import express, { type Router } from "express";
import { isExpiryChoice, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../shared/access.js";
import { hashPassword } from "./access.js";
import { enabled, signedIn } from "./admin.js";
import { db } from "./db/index.js";
import { documents } from "./db/schema.js";
import { expireDocument, type ExpiryEvents } from "./expiry.js";
import { ROOM_ID } from "./rooms.js";

/**
 * What the admin can do to one document from the directory: delete it, lock
 * or unlock it, and set or clear when it deletes itself. The same effects as
 * the owner's own controls, without needing the owner's password.
 */
export function adminDocumentRoutes(events: ExpiryEvents & { accessChanged: (id: string) => void }): Router {
  const router = express.Router();
  router.use("/api/admin/documents/:id", enabled, signedIn, (req, res, next) => {
    if (!ROOM_ID.test(String(req.params.id))) res.status(400).json({ error: "bad-id" });
    else next();
  });

  router.delete("/api/admin/documents/:id", (req, res) => {
    if (expireDocument(String(req.params.id), events)) res.json({ ok: true });
    else res.sendStatus(404);
  });

  router.put("/api/admin/documents/:id/protection", express.json({ limit: "2kb" }), (req, res) => {
    const id = String(req.params.id);
    const { protect, password } = (req.body ?? {}) as { protect?: unknown; password?: unknown };
    let set: { passwordHash: string | null; protect: "view" | "edit" | null };
    if (protect === null) {
      set = { passwordHash: null, protect: null };
    }
    else if ((protect === "view" || protect === "edit")
      && typeof password === "string"
      && password.length >= MIN_PASSWORD_LENGTH
      && password.length <= MAX_PASSWORD_LENGTH) {
      set = { passwordHash: hashPassword(password), protect };
    }
    else {
      res.status(400).json({ error: "bad-password" });
      return;
    }
    const updated = db.update(documents).set(set).where(eq(documents.id, id)).run();
    if (updated.changes === 0) {
      res.sendStatus(404);
      return;
    }
    // Everyone connected reconnects and is asked again under the new rule.
    events.accessChanged(id);
    res.json({ ok: true, protect: set.protect });
  });

  router.put("/api/admin/documents/:id/expiry", express.json({ limit: "1kb" }), (req, res) => {
    const id = String(req.params.id);
    const expiresIn = (req.body as { expiresIn?: unknown } | undefined)?.expiresIn;
    if (expiresIn !== null && !isExpiryChoice(expiresIn)) {
      res.status(400).json({ error: "bad-expiry" });
      return;
    }
    const expiresAt = expiresIn === null ? null : new Date(Date.now() + expiresIn);
    const updated = db.update(documents).set({ expiresAt }).where(eq(documents.id, id)).run();
    if (updated.changes === 0) {
      res.sendStatus(404);
      return;
    }
    const value = expiresAt?.getTime() ?? null;
    events.changed(id, value);
    res.json({ expiresAt: value });
  });

  return router;
}
