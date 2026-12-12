/** 商品一覧だけの表示。正式名称、検索、商品区分および識別情報は変更しない。 */
export function productMasterDisplayName(officialName: string): string {
  const name = officialName.trim();
  const unprefixed = name.replace(
    /^(?:(?:ポケモンカードゲーム\s*)?(?:MEGA|メガ|スカーレット[＆&]バイオレット|ソード[＆&]シールド|サン[＆&]ムーン)?\s*)?(?:(?:強化|ハイクラス|スペシャル)?拡張パック|ハイクラスパック|スペシャルパック)\s*[：:]?\s*/iu,
    "",
  ).trim();
  if (!unprefixed || unprefixed === name) return name;
  // 名前全体を囲むカギ括弧だけを外す。別版を区別する後続表記は残す。
  return /^(?:「([^」]+)」|『([^』]+)』)$/u.exec(unprefixed)?.slice(1).find(Boolean) ?? unprefixed;
}
