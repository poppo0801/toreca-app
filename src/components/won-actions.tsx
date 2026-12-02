"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { useApplyExit } from "@/components/apply-exit";
import { ProfileAvatar } from "@/components/profile-avatar";
import { BoxReceiptDialog } from "@/components/box-receipt-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ReceiveQuantityDialog } from "@/components/receive-quantity-dialog";
import { needsQuantityInput, receiveTargets } from "@/lib/receive-quantity";
import { productName } from "@/lib/finance";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { hasSeparateSteps, wonProgress } from "@/lib/lottery-flow";
import { useViewScope } from "@/components/user-scope";
import { ownerIdOf, scopedApplications } from "@/lib/profile-link";
import { useBusy } from "@/lib/use-busy";
import { cn } from "@/lib/utils";
import type { Application, Lottery } from "@/types/domain";

const TONE: Record<string, string> = {
  overdue: "font-bold text-danger",
  open: "font-medium",
  unknown: "text-muted-foreground",
  waiting_start: "text-muted-foreground",
  done: "text-success",
};

/**
 * 現在のプロフィールの購入／受取の記録ボタン。
 *  - 購入と受取が同じ期間（通常・店頭）: 「受取を記録」だけ。
 *  - 期間を分けた抽選: 「購入を記録」→「受取を記録」の順。購入後は「✓購入済」を示す。
 *  - 通販・発送の抽選: 「購入を記録」「受取を記録」を並べて出し、押した方が「✓購入済」「✓受取済」に変わる（別々の状態）。
 * 購入記録は応募ごとに1件（受取済みにしたときに DB 関数が1件だけ作る。何度押しても二重計上しない）。期間前に押したときは確認する（履歴の補正は期間外でも可能）。
 */
/** 受取の記録のあと、BOXの購入があればシュリンク状態の入力を促す（「あとで」で閉じられる。購入履歴の編集からも記録できる） */
function ReceiptPrompt({ applicationId, lotteryId, initialDate, onClose }: { applicationId: string; lotteryId: string; initialDate?: string; onClose: () => void }) {
  const { data, persistent } = useApp();
  const exit = useApplyExit();
  const purchase = data.purchases.find((p) => p.applicationId === applicationId);
  const items = persistent ? (purchase?.items ?? []).filter((i) => i.unit === "box" && i.id).map((i) => ({ id: i.id as string, quantity: i.quantity, label: productName(data, i.productId, i.productLabel) })) : [];
  const shown = items.length > 0;
  // 入力画面を出している間は、カードを一覧に残す。閉じたら（当選タブから外れていれば）退出アニメーションで見送る（Stage 7E）
  useEffect(() => {
    if (!shown) return;
    exit?.pin(lotteryId, true);
    return () => exit?.pin(lotteryId, false);
  }, [exit, lotteryId, shown]);
  if (!shown) return null; // 保存先がない（デモ）・BOXの購入がないときは出さない
  return <BoxReceiptDialog items={items} {...(initialDate ? { initialDate } : {})} onClose={onClose} />;
}

export function WonRecordButtons({ lottery, app, ownerLabel }: { lottery: Lottery; app: Application; ownerLabel?: string }) {
  const { now, actions } = useApp();
  const exit = useApplyExit();
  const [busy, run] = useBusy();
  const [confirm, setConfirm] = useState<"purchase" | "receive" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [receiptFor, setReceiptFor] = useState<string | null>(null);
  const [receiptDay, setReceiptDay] = useState<string | undefined>(undefined);
  // 実際に購入した数量の入力（2BOX以上・パック単位・複数商品の抽選。2026-12）
  const [qtyOpen, setQtyOpen] = useState(false);
  const targets = receiveTargets(lottery, app);
  const p = wonProgress(lottery, app, now);
  const split = hasSeparateSteps(lottery);
  const shipping = lottery.receiveMethod === "shipping";

  // 受取の記録: 当選タブから外れるときは、他のタブと共通の退出アニメーション（右へスライド → 画面外 → 下のカードが上へ詰まる）。
  // 保存に成功したときだけ一覧から外し、失敗したらカードを元に戻す。他のプロフィールの当選が残るカードは外れない（Stage 7E）
  const exec = (kind: "purchase" | "receive", quantities?: Record<string, number>, receivedOn?: string) =>
    run(async () => {
      setError(null);
      const handle = kind === "receive" ? exit?.begin(lottery.id) : undefined;
      let res: Awaited<ReturnType<typeof actions.setFulfillment>>;
      try {
        res = receivedOn ? await actions.setFulfillment(app.id, "purchased", quantities, receivedOn) : quantities ? await actions.setFulfillment(app.id, "purchased", quantities) : await actions.setFulfillment(app.id, kind === "purchase" ? "procedure_done" : "purchased");
      } catch (e) {
        handle?.fail();
        throw e;
      }
      if (!res.ok) {
        setError(res.error);
        handle?.fail();
      } else {
        if (kind === "receive") {
          setReceiptDay(receivedOn);
          setReceiptFor(app.id);
        }
        handle?.ok();
      }
    });
  // 受取: 数量の入力が要る抽選は、数量を入れてから記録する（1BOXなどは省略してそのまま記録）
  const go = (kind: "purchase" | "receive") => (kind === "receive" && needsQuantityInput(targets) ? setQtyOpen(true) : void exec(kind));
  const press = (kind: "purchase" | "receive") => (p.status === "waiting_start" ? setConfirm(kind) : go(kind));
  const qtyDialog = qtyOpen && (
    <ReceiveQuantityDialog
      targets={targets}
      ownerLabel={ownerLabel}
      onClose={() => setQtyOpen(false)}
      onSubmit={async (q, day) => {
        setQtyOpen(false);
        await exec("receive", q, day);
        return null;
      }}
    />
  );
  const confirmDialog = (
    <Dialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
      <DialogContent>
        <DialogTitle>期間前ですが記録しますか？</DialogTitle>
        <DialogDescription>
          {ownerLabel ? `${ownerLabel}の記録として、` : ""}{p.label}。{confirm === "purchase" ? "購入" : "受取"}の期間より前です。履歴の補正などで記録する場合のみ「記録する」を押してください。
        </DialogDescription>
        <div className="mt-4 flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="outline">キャンセル</Button>
          </DialogClose>
          <Button
            onClick={() => {
              const k = confirm;
              setConfirm(null);
              if (k) go(k);
            }}
          >
            記録する
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );

  const doneChip = (label: string, testId: string) => (
    <span data-testid={testId} className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-success/60 bg-success/10 px-2 py-1 text-xs font-bold text-success">
      <Check className="size-3.5" strokeWidth={2.6} aria-hidden="true" />
      {label}
    </span>
  );
  // 辞退した当選（2026-12）: 記録の操作は出さず「辞退」を示す（取り消しは抽選の詳細から）
  if (app.fulfillment === "declined")
    return (
      <span data-testid="won-declined" className="inline-flex shrink-0 items-center rounded-full border px-2 py-1 text-xs font-bold text-muted-foreground">
        辞退
      </span>
    );
  // 通販・発送: 購入と受取の両方の操作を並べる。押した方が「✓購入済」「✓受取済」になる（現在のプロフィールの応募だけ）
  if (shipping) {
    const purchased = app.fulfillment !== "none";
    const received = app.fulfillment === "purchased";
    return (
      <>
        <span className="inline-flex shrink-0 items-center gap-1.5" data-testid="ship-steps">
          {purchased ? (
            doneChip("購入済", "won-purchased")
          ) : (
            <Button size="sm" disabled={busy} onClick={() => press("purchase")} data-testid="record-purchase">
              購入を記録
            </Button>
          )}
          {received ? (
            doneChip("受取済", "won-done")
          ) : (
            <Button size="sm" variant={purchased ? "default" : "outline"} disabled={busy} onClick={() => press("receive")} data-testid="record-receive">
              受取を記録
            </Button>
          )}
        </span>
        {error && (
          <span role="alert" className="sr-only">
            {error}
          </span>
        )}
        {confirmDialog}
        {qtyDialog}
        {receiptFor && <ReceiptPrompt applicationId={receiptFor} lotteryId={lottery.id} initialDate={receiptDay} onClose={() => setReceiptFor(null)} />}
      </>
    );
  }
  if (p.stage === "done") return doneChip("受取済", "won-done");
  return (
    <>
      <span className="inline-flex shrink-0 items-center gap-1.5">
        {split && p.stage === "receive" && doneChip("購入済", "won-purchased")}
        <Button size="sm" disabled={busy} onClick={() => press(p.stage === "purchase" ? "purchase" : "receive")} data-testid={p.stage === "purchase" ? "record-purchase" : "record-receive"}>
          {p.stage === "purchase" ? "購入を記録" : "受取を記録"}
        </Button>
      </span>
      {error && (
        <span role="alert" className="sr-only">
          {error}
        </span>
      )}
      {confirmDialog}
      {qtyDialog}
      {receiptFor && <ReceiptPrompt applicationId={receiptFor} lotteryId={lottery.id} initialDate={receiptDay} onClose={() => setReceiptFor(null)} />}
    </>
  );
}

/**
 * 当選タブのカード下段。対象は「現在のユーザー＋紐づくサブ」の当選で、当選したユーザーごとに1行（アイコン・次の手続きの期限・記録ボタン）を出す。
 * 購入・受取の記録は、その行のユーザー（応募の所有者）の記録として保存される。当選者が複数でも抽選カードは1枚のまま。
 * 世帯内の他のメインユーザー・紐づいていないサブの当選は出さない。
 */
export function WonRow({ lottery }: { lottery: Lottery }) {
  const { data, now, profile } = useApp();
  const scope = useViewScope();
  const idx = (a: Application) => data.profiles.findIndex((p) => p.id === ownerIdOf(data, a));
  const wonApps = scopedApplications(data, lottery.id, scope)
    .filter((a) => a.result === "won")
    .sort((a, b) => Number(ownerIdOf(data, b) === profile.id) - Number(ownerIdOf(data, a) === profile.id) || idx(a) - idx(b));
  if (wonApps.length === 0) return null;
  // 複数のユーザーが当選しているときは、誰の記録かを名前でも示す（アイコンの色だけに頼らない）
  const multi = wonApps.length > 1 || ownerIdOf(data, wonApps[0]) !== profile.id;

  return (
    <div className="border-t" data-testid="won-row">
      {wonApps.map((a, i) => {
        const owner = data.profiles.find((x) => x.id === ownerIdOf(data, a));
        const p = wonProgress(lottery, a, now);
        const done = a.fulfillment === "purchased";
        const bought = a.fulfillment === "procedure_done";
        return (
          <div key={a.id} className={cn("flex items-center gap-2 px-2.5 py-1.5", i > 0 && "border-t border-dashed")} data-testid="won-item" data-owner={owner?.id}>
            {owner && (
              <span className="relative inline-flex shrink-0 items-center gap-1" title={`${owner.label}: 当選${done ? "・受取済み" : bought ? "・購入手続き済み" : ""}`} data-won-done={done || undefined}>
                <ProfileAvatar profile={owner} size="xs" />
                {multi && <span className="max-w-[4rem] truncate text-[11px] text-muted-foreground">{owner.label}</span>}
                {done && <Check className="absolute -bottom-1 -left-1 size-3 rounded-full bg-success p-px text-background" strokeWidth={3} aria-hidden="true" />}
              </span>
            )}
            <span className={cn("min-w-0 flex-1 truncate text-xs", TONE[p.status])} data-testid="won-label" data-status={p.status}>
              {p.label}
            </span>
            <WonRecordButtons lottery={lottery} app={a} ownerLabel={multi ? owner?.label : undefined} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * 当選の辞退（2026-12。抽選の詳細から）。辞退すると当選タブから外れ、購入記録・収支は作らない。落選・削除とは別の状態で、
 * 辞退の記録（利用者・抽選・系列・店舗・日時）は内部に残る（次回以降の抽選でのペナルティの確認のため）。辞退の取り消しも詳細から行える（記録は残る）。
 * 受取（購入）を記録済みの当選は辞退にできない（購入記録を消さない）。
 */
export function DeclineControl({ app, ownerLabel }: { app: Application; ownerLabel?: string }) {
  const { actions } = useApp();
  const [open, setOpen] = useState<"decline" | "undo" | null>(null);
  if (app.result !== "won" || app.fulfillment === "purchased") return null;
  const declined = app.fulfillment === "declined";
  const who = ownerLabel ? `${ownerLabel}の当選を` : "この当選を";
  return (
    <>
      <Button size="sm" variant="ghost" className="border bg-muted font-medium text-muted-foreground shadow-sm hover:bg-muted/70" onClick={() => setOpen(declined ? "undo" : "decline")} data-testid={declined ? "undo-decline" : "decline-award"}>
        {declined ? "辞退を取り消す" : "辞退"}
      </Button>
      {open === "decline" && (
        <ConfirmDialog
          testId="decline"
          title={`${who}辞退しますか？`}
          description="辞退すると当選タブに表示されなくなり、購入記録・収支は作成しません。落選や削除とは別の「辞退」として記録し、辞退の履歴（系列・店舗・日時）は残ります。"
          confirmLabel="辞退する"
          danger
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            const r = await actions.declineAward(app.id);
            return r.ok ? null : r.error;
          }}
        />
      )}
      {open === "undo" && (
        <ConfirmDialog
          testId="undo-decline"
          title="辞退を取り消しますか？"
          description="当選の手続き（購入・受取）を続けられる状態に戻します。辞退した記録は履歴として残ります。"
          confirmLabel="取り消す"
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            const r = await actions.undoDeclineAward(app.id);
            return r.ok ? null : r.error;
          }}
        />
      )}
    </>
  );
}
