"use client";

import { useExpansionMasters } from "@/components/use-expansion-masters";
import { packDisplayName } from "@/lib/zukan/expansion";
import { cn } from "@/lib/utils";

/**
 * 商品コード（パック番号。例: SV8）の小さな角丸の枠。相場調査メモの一覧・本日の調査結果・調査履歴で共通（2026-12 表示の統一）。
 */
export function PackCode({ code, className }: { code: string; className?: string }) {
  if (!code.trim()) return null;
  return (
    <span className={cn("max-w-[4.5rem] shrink-0 truncate rounded-md border border-muted-foreground/50 px-1.5 text-[10px] font-normal leading-4 text-muted-foreground", className)} title={code} data-testid="pack-code">
      {code}
    </span>
  );
}

/** 収録パック名（枠なし・小さな文字・省略しない）。商品コードから収録パックマスターの正式名称が一つに決まるときは、その名称 */
export function PackName({ cardNumber, setName, className }: { cardNumber: string; setName: string; className?: string }) {
  const masters = useExpansionMasters();
  const name = packDisplayName(masters, cardNumber, setName);
  if (!name) return null;
  return (
    <span className={cn("block break-words text-[10px] font-normal leading-tight text-muted-foreground", className)} data-testid="pack-name">
      {name}
    </span>
  );
}
