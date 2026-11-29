import { useState } from "react";
import { EXPIRY_CHOICES, MIN_PASSWORD_LENGTH } from "@shared/access";
import { t } from "../i18n";

/** The same order as EXPIRY_CHOICES: an hour, a day, a week, a month. */
const EXPIRY_LABELS = ["expiry.1h", "expiry.24h", "expiry.7d", "expiry.30d"] as const;

/**
 * Delete, lock or unlock, and set when it deletes itself — for one document,
 * from the directory, without its password. Each says whether it worked.
 */
export default function DocumentActions({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function send(path: string, method: string, body?: unknown): Promise<boolean> {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/admin/documents/${encodeURIComponent(id)}${path}`, {
        method,
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      setMessage(t(response.ok ? "admin.actionDone" : "admin.actionFailed"));
      return response.ok;
    }
    catch {
      setMessage(t("admin.actionFailed"));
      return false;
    }
    finally {
      setBusy(false);
    }
  }

  const lock = (protect: "view" | "edit") => {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setMessage(t("admin.passwordShort", { min: MIN_PASSWORD_LENGTH }));
      return;
    }
    void send("/protection", "PUT", { protect, password }).then((ok) => ok && setPassword(""));
  };

  return (
    <div className="admin-actions">
      <h3 className="admin-subheading">{t("admin.actions")}</h3>
      <div className="admin-actions-row">
        <input
          type="password"
          value={password}
          placeholder={t("admin.passwordPlaceholder")}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="new-password"
        />
        <button type="button" disabled={busy} onClick={() => lock("edit")}>{t("admin.lockEdit")}</button>
        <button type="button" disabled={busy} onClick={() => lock("view")}>{t("admin.lockView")}</button>
        <button type="button" disabled={busy} onClick={() => void send("/protection", "PUT", { protect: null })}>
          {t("admin.unlockDoc")}
        </button>
      </div>
      <div className="admin-actions-row">
        <label>
          {t("admin.expiryLabel")}
          {" "}
          <select
            disabled={busy}
            defaultValue=""
            onChange={(event) => {
              const value = event.target.value;
              if (value === "") return;
              void send("/expiry", "PUT", { expiresIn: value === "never" ? null : Number(value) });
              event.target.value = "";
            }}
          >
            <option value="">—</option>
            <option value="never">{t("expiry.never")}</option>
            {EXPIRY_CHOICES.map((ms, i) => <option key={ms} value={ms}>{t(EXPIRY_LABELS[i] ?? "expiry.30d")}</option>)}
          </select>
        </label>
        <button
          type="button"
          className="admin-danger"
          disabled={busy}
          onClick={() => {
            if (window.confirm(t("admin.deleteConfirm", { id }))) {
              void send("", "DELETE").then((ok) => ok && onDeleted());
            }
          }}
        >
          {t("admin.deleteDoc")}
        </button>
      </div>
      {message && <p className="admin-muted">{message}</p>}
    </div>
  );
}
