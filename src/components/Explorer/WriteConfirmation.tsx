import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Connection } from "../../types";
import { Icon } from "../Common/Icon";
import { extractNamespace } from "../../utils/connection";

export function isProduction(connection?: Connection | null) {
  return /^(prod|production|producci[oó]n)$/i.test(connection?.environment?.trim() ?? "");
}

interface Props {
  connection?: Connection | null;
  target: string;
  requireTypedTarget?: boolean;
  onChange: (allowed: boolean) => void;
}

export function WriteConfirmation({ connection, target, requireTypedTarget = true, onChange }: Props) {
  const { t } = useTranslation();
  const [approval, setApproval] = useState({ key: "", value: "" });
  const prod = isProduction(connection);
  const key = JSON.stringify([connection?.id, connection?.environment, target]);
  const value = approval.key === key ? approval.value : "";
  const targetConfirmed = !!target && (!requireTypedTarget || value === target);
  const allowed = !!connection && !connection.readOnly && (!prod || targetConfirmed);
  useEffect(() => { onChange(allowed); }, [allowed, onChange]);
  if (!connection) return null;
  if (connection.readOnly) return <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">{t("connectionAuth.readOnlyHint")}</p>;
  if (!prod || !target) return null;
  const Container = requireTypedTarget ? "label" : "div";
  return (
    <Container className="block break-words rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-950 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100">
      <strong className="mb-1 flex items-start gap-2 text-red-800 [overflow-wrap:anywhere] last:mb-0 dark:text-red-300">
        <Icon name="alertTriangle" className="shrink-0" size={15} />{t("safety.production")} · {connection.name} · {extractNamespace(connection.connectionString)}</strong>
      {requireTypedTarget && <>
        {t("safety.typeTarget", { target })}
        <input value={value} onChange={event => setApproval({ key, value: event.target.value })}
          autoComplete="off" spellCheck={false} className="bm-field mt-2 w-full border-red-300 font-mono dark:border-red-800" />
      </>}
    </Container>
  );
}
