// 本番の読み取り専用スクリプトから、アプリの TypeScript の純関数（画面と同じ絞り込み等）を呼ぶための解決フック（LIVE_SNAPSHOT_REVIEW）。
// Node 24 の型の除去（.ts をそのまま読む）に、"@/..." の別名・拡張子の省略・"server-only" の空の置き換えを足すだけ。書き込みは一切しない。
//   node --import ./scripts/lib/ts-alias-register.mjs scripts/<名前>.mjs
import { existsSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const tryFile = (base) => {
  for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) if (existsSync(c) && !c.endsWith(path.sep)) return c;
  return null;
};
export async function resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  if (specifier.startsWith("@/")) {
    const f = tryFile(path.join(root, "src", specifier.slice(2)));
    if (f) return { url: pathToFileURL(f).href, shortCircuit: true };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:") && !path.extname(specifier)) {
    const f = tryFile(path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier));
    if (f) return { url: pathToFileURL(f).href, shortCircuit: true };
  }
  return next(specifier, context);
}
import { readFileSync } from "node:fs";
/** JSON の import（アプリ側は import 属性なしで読む）を JSON として読む */
export async function load(url, context, next) {
  if (url.startsWith("file:") && url.endsWith(".json")) return { format: "json", source: readFileSync(fileURLToPath(url), "utf8"), shortCircuit: true };
  return next(url, context);
}
