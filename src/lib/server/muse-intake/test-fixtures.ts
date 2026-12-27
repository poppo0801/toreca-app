/** テスト専用: 全24項目の申告を満たす合成提案の補助（値が無い項目は basis=unknown＋absence=not_stated で埋める） */
import { FIELD_KEYS } from "@/lib/judgment/xsource/lottery-fields";
import { validateItem } from "./validate";

export function withAllFields<T>(raw: T): T {
  const r = raw as unknown as { decision?: string; fields?: Record<string, unknown> };
  if (!r || typeof r !== "object" || (r.decision !== "register" && r.decision !== "tentative")) return raw;
  const fields: Record<string, unknown> = { ...(r.fields ?? {}) };
  for (const k of FIELD_KEYS) if (!(k in fields)) fields[k] = { value: null, basis: "unknown", quote: null, absence: "not_stated" };
  return { ...r, fields } as unknown as T;
}
export const validateFull = (raw: unknown) => validateItem(withAllFields(raw));
