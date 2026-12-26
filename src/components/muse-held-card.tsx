"use client";

import { useEffect, useState, useTransition } from "react";
import { useApp } from "@/components/app-provider";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { loadMuseDetailAction, resolveMuseAction } from "@/app/(app)/lotteries/candidates/muse-actions";
import { museReasonLabels } from "@/lib/muse-reason-label";
import type { MuseBrief, MuseDetail, MuseHeldRow } from "@/lib/server/muse-intake/resolve";

const EDITABLE = [["product", "商品"], ["store", "店舗"], ["chain", "系列"], ["deadline", "応募締切"], ["apply_method", "応募方法"], ["quantity", "口数"], ["conditions", "応募条件"]] as const;
const OUTCOME: Record<string, string> = { registered: "1件登録しました", already_registered: "登録済みです（再登録しません）", duplicate_skipped: "既存の抽選と同じため再登録しませんでした", recorded: "記録しました" };

/** 「YYYY-MM-DD」「YYYY-MM-DD HH:mm」を通常カードと同じ「M/D」「M/D HH:mm」にする。不明は「未確認」 */
export function museDate(v: string | null): string {
  const m = v?.match(/^\d{4}-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/);
  return m ? `${Number(m[1])}/${Number(m[2])}${m[3] ? ` ${m[3]}` : ""}` : "未確認";
}
export const musePeriodLine = (b: MuseBrief): string => `応募 ${museDate(b.applyStart)}〜${museDate(b.deadline)} ・ 発表 ${museDate(b.resultAt)}`;
export const museTitle = (r: MuseHeldRow): string => [r.brief.chain, r.brief.store].filter(Boolean).join(" ") || r.itemLabel || "店舗は未確認";
/** 不足している項目（通常カードと同じ見た目のバッジ）。値が無い項目だけ */
export function museBadges(b: MuseBrief): string[] {
  return [!b.product && "商品不明", !b.deadline && "応募締切", !b.store && "店舗不明", !b.chain && "系列不明", !b.resultAt && "当選発表日"].filter((x): x is string => Boolean(x));
}

/** Muse取込の保留・仮登録を、通常の抽選候補と同じカード形式で出す（操作は行をタップして開く詳細で行う） */
export function MuseHeldCard({ row, onOpen }: { row: MuseHeldRow; onOpen: () => void }) {
  const title = museTitle(row);
  const reasons = row.heldReasons.length ? museReasonLabels(row.heldReasons).join("、") : row.decision === "tentative" ? "仮登録（確認待ち）" : "確認待ち";
  return (
    <li className="rounded-xl border bg-card shadow-card" data-testid="candidate-card" data-source="muse">
      <button type="button" onClick={onOpen} className="flex w-full items-start gap-2.5 px-2.5 pt-2 text-left" aria-label={`${title}の詳細`} data-testid="candidate-open">
        <span className="min-w-0 flex-1 text-xs">
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-sm font-bold">{title}</span>
            <span className="shrink-0 rounded border border-warn px-1 text-[10px] font-bold text-warn" data-testid="muse-state">{row.decision === "tentative" ? "仮登録" : "要確認"}</span>
          </span>
          <span className="block truncate">{row.brief.product || "商品名は未確認"}</span>
          <span className="block truncate text-muted-foreground">{musePeriodLine(row.brief)}</span>
          <span className="block truncate text-muted-foreground">Muse取込{row.lotteryId ? "・登録済みの抽選あり" : ""}</span>
          <span className="block truncate text-warn" data-testid="candidate-reason">保留：{reasons}</span>
        </span>
      </button>
      <div className="flex items-end gap-1.5 px-2.5 pb-2 pt-1">
        <ul className="flex min-w-0 flex-1 flex-wrap content-end gap-1" aria-label="不足している情報" data-testid="candidate-badges">
          {museBadges(row.brief).map((b) => (
            <li key={b} className="rounded-full border border-warn/40 bg-warn/10 px-1.5 py-px text-[10px] font-medium leading-4 text-warn">{b}</li>
          ))}
        </ul>
        <Button size="sm" onClick={onOpen} data-testid="candidate-review">確認・登録</Button>
      </div>
    </li>
  );
}

/** 詳細（通常候補の詳細と同じシート）。承認して登録・保留・却下を行う。項目は修正する場合のみ入力 */
export function MuseHeldSheet({ row, onClose, onDone }: { row: MuseHeldRow; onClose: () => void; onDone: (proposalId: string, message: string, decision: string) => void }) {
  const { profile } = useApp();
  const [detail, setDetail] = useState<MuseDetail | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  useEffect(() => {
    let live = true;
    void loadMuseDetailAction({ proposalId: row.proposalId, actor: profile.id }).then((d) => {
      if (!live) return;
      if (d.ok) setDetail(d.detail); else setMsg(d.error);
    });
    return () => { live = false; };
  }, [row.proposalId, profile.id]);
  const act = (decision: string) => start(async () => {
    const r = await resolveMuseAction({ proposalId: row.proposalId, decision, actor: profile.id, ...(decision === "approve_with_edits" ? { edits } : {}) });
    if (r.ok) onDone(row.proposalId, OUTCOME[r.outcome] ?? "完了しました", decision); else setMsg(r.error);
  });
  const d = detail;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent aria-describedby="muse-detail-desc" data-testid="muse-held-detail">
        <div className="flex items-start gap-2.5 px-4 pb-2 pt-1">
          <div className="min-w-0 flex-1">
            <SheetTitle className="text-sm">{museTitle(row)}</SheetTitle>
            <SheetDescription id="muse-detail-desc">{row.brief.product || "商品名は未確認"}</SheetDescription>
          </div>
          <SheetClose className="min-h-10 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted">閉じる</SheetClose>
        </div>
        <SheetBody className="space-y-3 border-t pt-3 text-xs">
          {(() => {
            const rs = museReasonLabels(d?.heldReasons ?? row.heldReasons);
            return (
              <p className="rounded-md bg-warn/10 px-2 py-1 text-warn" data-testid="opportunity-reason">
                保留：{rs.length ? rs.join("、") : "自動登録の停止中、または確認待ちです"}
              </p>
            );
          })()}
          {d && (
            <dl className="space-y-1" data-testid="muse-detail-items">
              {EDITABLE.map(([k, label]) => {
                const f = d.fields.find((x) => x.key === k);
                return (
                  <div key={k} className="flex gap-2">
                    <dt className="w-16 shrink-0 text-muted-foreground">{label}</dt>
                    <dd className="min-w-0 flex-1 break-words">{f?.value ?? "未確認"}{f && f.basis !== "observed" ? "（推測）" : ""}</dd>
                  </div>
                );
              })}
              {d.sourceUrls[0] && (
                <div className="flex gap-2">
                  <dt className="w-16 shrink-0 text-muted-foreground">情報源</dt>
                  <dd className="min-w-0 flex-1"><a className="break-all text-info underline" href={d.sourceUrls[0]} target="_blank" rel="noreferrer noopener">公式ページを開く</a></dd>
                </div>
              )}
            </dl>
          )}
          <div className="grid grid-cols-1 gap-1">
            {EDITABLE.map(([k, label]) => (
              <label key={k}>{label}（修正する場合のみ）
                <input className="mt-0.5 w-full rounded border bg-input px-2 py-1 text-sm" value={edits[k] ?? ""} onChange={(e) => setEdits((s) => ({ ...s, [k]: e.target.value }))} maxLength={400} />
              </label>
            ))}
          </div>
          {msg && <p role="status" className="text-danger">{msg}</p>}
          <div className="flex justify-end gap-1.5">
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => act("reject")}>却下</Button>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => act("hold")}>保留</Button>
            <Button type="button" size="sm" disabled={pending} onClick={() => act("approve_with_edits")}>承認して登録</Button>
          </div>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
