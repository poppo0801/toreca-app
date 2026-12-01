/**
 * コレクションの購入元（2026-12: 自由記述 → 系列＋店舗）。純関数。
 *  - 系列・店舗マスターを使い、他の機能（支出・BOX登録）と同じ選択部品（ChainStoreFields）で入力する。
 *  - 保存: chain_id / store_id（マスターにあるとき）と、表示用の名称 source（「系列 店舗」）。マスターに無い系列・店舗は名称だけ。
 *  - 旧データ（自由記述だけ）は、選び直すまで元の文字をそのまま残す（系列欄に元の文字を入れて表示。保存しても同じ文字になる）。
 */
export interface MasterRefLike {
  id: string | null;
  name: string;
}
export interface SourceValue {
  chain: MasterRefLike;
  store: MasterRefLike;
}

interface Masters {
  chains: readonly { id: string; name: string }[];
  stores: readonly { id: string; name: string; chainId: string }[];
}

/** 画面の初期値: 系列・店舗のIDがあればマスターの名称。無ければ元の文字（旧データ）を系列欄に入れる */
export function sourceValueOf(h: { source: string; chainId?: string | null; storeId?: string | null }, m: Masters): SourceValue {
  const store = h.storeId ? m.stores.find((s) => s.id === h.storeId) : undefined;
  const chainId = h.chainId ?? store?.chainId ?? null;
  const chain = chainId ? m.chains.find((c) => c.id === chainId) : undefined;
  if (chain || store) return { chain: chain ? { id: chain.id, name: chain.name } : { id: null, name: "" }, store: store ? { id: store.id, name: store.name } : { id: null, name: "" } };
  return { chain: { id: null, name: h.source.trim() }, store: { id: null, name: "" } };
}

/** 保存する値: マスターのID（無ければ null）と、表示用の名称「系列 店舗」（120文字まで） */
export function sourceFields(v: SourceValue): { chainId: string | null; storeId: string | null; source: string } {
  const source = [v.chain.name.trim(), v.store.name.trim()].filter(Boolean).join(" ").slice(0, 120);
  return { chainId: v.chain.id, storeId: v.store.id, source };
}
