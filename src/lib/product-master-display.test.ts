import { expect, it } from "vitest";
import { productMasterDisplayName } from "./product-master-display";

it.each([
  ["拡張パック「30th CELEBRATION」", "30th CELEBRATION"],
  ["ポケモンカードゲーム MEGA ハイクラスパック『MEGAドリームex』", "MEGAドリームex"],
  ["強化拡張パック ポケモンカード151", "ポケモンカード151"],
  ["拡張パック「サンプル」特別版", "「サンプル」特別版"],
  ["30th CELEBRATION プレミアムデッキセット エーフィ・ブラッキー", "30th CELEBRATION プレミアムデッキセット エーフィ・ブラッキー"],
  ["拡張パック", "拡張パック"],
])("%s → %s", (input, expected) => expect(productMasterDisplayName(input)).toBe(expected));
