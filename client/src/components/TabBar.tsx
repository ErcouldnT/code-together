import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { t } from "../i18n";
import { recentDocuments } from "../recent";
import { closeTab, openTab, useTabs } from "../tabs";

/** The open documents, one tab each; the current one is the address bar's. */
export default function TabBar({ documentId }: { documentId: string }) {
  const tabs = useTabs();
  const navigate = useNavigate();

  useEffect(() => openTab(documentId), [documentId]);

  // Only worth the row once there is something to switch between.
  if (tabs.length < 2) return null;

  const titles = new Map(recentDocuments().map((entry) => [entry.id, entry.title]));

  const close = (id: string) => {
    const next = closeTab(id);
    if (id === documentId) navigate(next ? `/${next}` : "/");
  };

  return (
    <nav className="tabbar" aria-label={t("tabs.label")}>
      {tabs.map((id) => (
        <div key={id} className="tab" aria-current={id === documentId ? "page" : undefined}>
          <Link className="tab-link" to={`/${id}`} title={titles.get(id) || id}>
            {titles.get(id) || id}
          </Link>
          <button type="button" className="tab-close" aria-label={t("tabs.close")} onClick={() => close(id)}>
            ×
          </button>
        </div>
      ))}
      <Link className="tab-new" to="/" aria-label={t("tabs.new")} title={t("tabs.new")}>+</Link>
    </nav>
  );
}
