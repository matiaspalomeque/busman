import { useTranslation } from "react-i18next";
import type { Connection } from "../../types";
import { Icon } from "../Common/Icon";
import { extractNamespace } from "../../utils/connection";

export function isProduction(connection?: Connection | null) {
  return /^(prod|production|producci[oó]n)$/i.test(connection?.environment?.trim() ?? "");
}

export function WriteWarning({ connection }: { connection?: Connection | null }) {
  const { t } = useTranslation();
  if (!connection) return null;
  if (connection.readOnly) return <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">{t("connectionAuth.readOnlyHint")}</p>;
  if (!isProduction(connection)) return null;
  return (
    <div className="block break-words rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-950 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100">
      <strong className="mb-1 flex items-start gap-2 text-red-800 [overflow-wrap:anywhere] last:mb-0 dark:text-red-300">
        <Icon name="alertTriangle" className="shrink-0" size={15} />{t("safety.production")} · {connection.name} · {extractNamespace(connection.connectionString)}</strong>
    </div>
  );
}
