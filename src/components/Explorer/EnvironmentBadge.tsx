import { useTranslation } from "react-i18next";
import type { Connection } from "../../types";
import { safeColor } from "../../utils/color";
import { isProduction } from "./WriteConfirmation";

export function environmentLabel(connection: Connection) {
  return isProduction(connection) ? "PROD" : connection.environment?.trim().toUpperCase();
}

export function EnvironmentBadge({ connection }: { connection: Connection }) {
  const { t } = useTranslation();
  const label = environmentLabel(connection);
  if (!label) return null;
  const style = label === "PROD"
    ? "bg-rose-50 text-rose-800 dark:bg-rose-400/15 dark:text-rose-300"
    : label === "DEV"
      ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-300"
      : label === "QA" || label === "STAGING"
        ? "bg-amber-50 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300"
        : "bg-zinc-100 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-100";
  return (
    <span title={t("explorer.connectionsModal.env." + connection.environment, connection.environment ?? label)}
      className={"inline-flex max-w-[12rem] shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-4 tracking-wide [overflow-wrap:anywhere] " + style}>
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current"
        style={{ backgroundColor: safeColor(connection.environmentColor) }} />
      {label}
    </span>
  );
}
