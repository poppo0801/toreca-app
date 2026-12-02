"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { ProductThumb } from "@/components/product-image";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { productName, UNIT_LABEL } from "@/lib/finance";
import { quantityError, type ReceiveTarget } from "@/lib/receive-quantity";
import { jstToday } from "@/lib/ai/extraction";

/**
 * 受取記録の実際の購入数量（2026-12）。商品ごとに −／＋ で数量を入れる（初期値は購入できる数量）。
 * 例: 20パックまで購入できる当選で、実際は10パックだけ購入 → 10 にして記録する。購入記録・収支は実際の数量で作る。
 */
export function ReceiveQuantityDialog({ targets, ownerLabel, onClose, onSubmit }: { targets: ReceiveTarget[]; ownerLabel?: string; onClose: () => void; onSubmit: (q: Record<string, number>, receivedOn: string) => Promise<string | null> }) {
  const { data } = useApp();
  // 受取日（2026-12）: 後日に記録するときは実際の受取日を選ぶ。購入記録・収支・コレクションの購入日になる（初期値は今日）
  const today = jstToday(new Date());
  const [day, setDay] = useState(today);
  const [q, setQ] = useState<Record<string, number>>(() => Object.fromEntries(targets.map((t) => [t.itemId, t.max])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (id: string, v: number, max: number) => setQ((c) => ({ ...c, [id]: Math.max(0, Math.min(max, v)) }));
  const submit = async () => {
    if (busy) return;
    const e = quantityError(targets, q);
    if (e) return setError(e);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return setError("受取日を入力してください");
    if (day > today) return setError("受取日に未来の日付は指定できません");
    setBusy(true);
    setError(null);
    const r = await onSubmit(q, day);
    setBusy(false);
    if (r) setError(r);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent data-testid="receive-qty-dialog">
        <DialogTitle>実際に購入した数量</DialogTitle>
        <DialogDescription>{ownerLabel ? `${ownerLabel}の記録として、` : ""}購入した数量を入力してください。購入記録・収支にはこの数量で記録します。</DialogDescription>
        <ul className="mt-2 space-y-2">
          {targets.map((t) => {
            const v = q[t.itemId] ?? t.max;
            const product = data.products.find((p) => p.id === t.productId);
            return (
              <li key={t.itemId} className="flex items-center gap-2 rounded-lg border px-2 py-1.5" data-testid="receive-qty-item">
                <span className="flex h-11 w-9 shrink-0 items-center justify-center">
                  <ProductThumb product={product} heightClass="h-11" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 break-words text-[13px] font-medium leading-snug">{productName(data, t.productId)}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    購入できる数量 {t.max}
                    {UNIT_LABEL[t.unit]}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <Button type="button" variant="outline" size="icon" className="size-10" disabled={busy || v <= 0} onClick={() => set(t.itemId, v - 1, t.max)} aria-label="1つ減らす" data-testid="receive-qty-minus">
                    <Minus className="size-4" aria-hidden="true" />
                  </Button>
                  <span className="min-w-[3.5rem] text-center text-base font-bold tabular-nums" aria-live="polite" data-testid="receive-qty-value">
                    {v}
                    <span className="ml-0.5 text-[11px] font-normal">{UNIT_LABEL[t.unit]}</span>
                  </span>
                  <Button type="button" variant="outline" size="icon" className="size-10" disabled={busy || v >= t.max} onClick={() => set(t.itemId, v + 1, t.max)} aria-label="1つ増やす" data-testid="receive-qty-plus">
                    <Plus className="size-4" aria-hidden="true" />
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
        <label className="mt-3 flex items-center justify-between gap-2 text-sm">
          受取日
          <input type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} className="h-11 w-[11rem] rounded-md border bg-input px-3 text-base" aria-label="受取日" data-testid="receive-date" />
        </label>
        {error && (
          <p role="alert" className="mt-2 text-xs text-danger" data-testid="receive-qty-error">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="outline" disabled={busy}>
              キャンセル
            </Button>
          </DialogClose>
          <Button disabled={busy} onClick={() => void submit()} data-testid="receive-qty-ok">
            受取を記録
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
