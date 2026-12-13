import { useState } from "react";
import { z } from "zod";

export type SearchKind = "grid" | "trace";
type Saved<T> = { name: string; query: T };

function storageKey(connectionId: string, kind: SearchKind) {
  return "busman.investigations.v1." + kind + "." + connectionId;
}

export function clearSavedSearches(connectionId: string) {
  for (const kind of ["grid", "trace"] as const) {
    try { localStorage.removeItem(storageKey(connectionId, kind)); } catch {}
  }
}

function readSaved<T>(key: string, schema: z.ZodType<T>): Saved<T>[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const item = z.object({ name: z.string().min(1).max(80), query: schema });
    return raw.flatMap((entry) => {
      const parsed = item.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    });
  } catch {
    return [];
  }
}

export function useSavedSearches<T>(connectionId: string, kind: SearchKind, schema: z.ZodType<T>) {
  const key = storageKey(connectionId, kind);
  const [saved, setSaved] = useState(() => readSaved(key, schema));
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const [failed, setFailed] = useState(false);
  const existing = saved.some((item) => item.name === name.trim());

  const persist = (next: Saved<T>[], selection: string) => {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setSaved(next);
      setSelected(selection);
      setName("");
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  const save = (query: T) => {
    if (name.trim() && !existing) persist([{ name: name.trim(), query }, ...saved], name.trim());
  };
  const remove = () => persist(saved.filter((item) => item.name !== selected), "");

  return { saved, name, setName, selected, setSelected, failed, existing, save, remove };
}
