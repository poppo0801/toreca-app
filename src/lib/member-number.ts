import { z } from "zod";

/**
 * 会員番号（プロフィール × 系列）の入力検証と並び替え。純関数。
 * 番号は文字列のまま扱い、先頭のゼロや桁を変えない（数値に変換しない）。
 * ログインのパスワード・決済情報は保存しない。外部AI解析・自動収集には渡さない。
 *
 * 2026-12: 系列に紐づかない「自由入力」（任意の名称＋コピーするテキスト）も登録できる。店舗以外のサービスの会員番号・メールアドレスなど。
 * 保存先・権限・非公開の扱いは系列の会員番号と同じ（chain_id が空で label がある行）。サブアカウント管理・パスワード管理とは別の機能。
 */
const noControl = (v: string) => !/[\u0000-\u001f\u007f]/.test(v);

export const memberNumberSchema = z.object({
  profileId: z.uuid(),
  chainId: z.uuid(),
  memberNo: z
    .string()
    .trim()
    .min(1, "会員番号を入力してください")
    .max(64, "会員番号は64文字以内で入力してください")
    // 制御文字（改行・タブ等）は入れない。ハイフン・英数字・記号はそのまま保存する
    .refine(noControl, "会員番号に使えない文字が含まれています"),
  note: z.string().trim().max(100, "補足は100文字以内で入力してください").default(""),
});
export type MemberNumberInput = z.input<typeof memberNumberSchema>;

export const memberNumberUpdateSchema = z.object({
  id: z.uuid(),
  memberNo: memberNumberSchema.shape.memberNo,
  note: memberNumberSchema.shape.note,
});

/** 自由入力（系列なし）: 名称とコピーするテキスト */
const freeLabel = z.string().trim().min(1, "名称を入力してください").max(40, "名称は40文字以内で入力してください").refine(noControl, "名称に使えない文字が含まれています");
const freeValue = z.string().trim().min(1, "コピーするテキストを入力してください").max(200, "コピーするテキストは200文字以内で入力してください").refine(noControl, "コピーするテキストに使えない文字が含まれています");
export const freeEntrySchema = z.object({ profileId: z.uuid(), label: freeLabel, value: freeValue });
export type FreeEntryInput = z.input<typeof freeEntrySchema>;
export const freeEntryUpdateSchema = z.object({ id: z.uuid(), label: freeLabel, value: freeValue });

export interface MemberNumber {
  id: string;
  profileId: string;
  /** 系列の会員番号は系列のID。自由入力は null */
  chainId: string | null;
  memberNo: string;
  note: string;
  /** 自由入力の名称（系列の会員番号では空） */
  label: string;
}

/** 系列名の検索（全角半角・大文字小文字・空白の差を無視した部分一致）。空の検索語は全件 */
export function matchesChain(chainName: string, query: string): boolean {
  const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  const q = norm(query);
  return q === "" || norm(chainName).includes(q);
}

/** 表示用の並び: 系列名の五十音（ロケール順）。選択中のプロフィールの、系列の会員番号だけ */
export function listFor(rows: MemberNumber[], profileId: string, chainName: (chainId: string) => string, query: string): MemberNumber[] {
  return rows
    .filter((r): r is MemberNumber & { chainId: string } => r.profileId === profileId && r.chainId !== null && matchesChain(chainName(r.chainId), query))
    .sort((a, b) => chainName(a.chainId).localeCompare(chainName(b.chainId), "ja"));
}

/** 自由入力の一覧（選択中のプロフィールの分）。名称で検索・五十音順 */
export function freeListFor(rows: MemberNumber[], profileId: string, query: string): MemberNumber[] {
  return rows.filter((r) => r.profileId === profileId && r.chainId === null && matchesChain(r.label, query)).sort((a, b) => a.label.localeCompare(b.label, "ja"));
}
