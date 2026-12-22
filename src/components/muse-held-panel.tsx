"use client";

import { useState, useTransition } from "react";
import { useApp } from "@/components/app-provider";
import { Button } from "@/components/ui/button";
import { loadMuseDetailAction, resolveMuseAction } from "@/app/(app)/lotteries/candidates/muse-actions";
import type { MuseDetail, MuseHeldRow } from "@/lib/server/muse-intake/resolve";

const EDITABLE = ["product", "store", "chain", "deadline", "apply_method", "quantity", "conditions"] as const;
const OUTCOME: Record<string, string> = { registered: "1件登録しました", already_registered: "登録済みです（再登録しません）", duplicate_skipped: "既存の抽選と同じため再登録しませんでした", recorded: "記録しました" };

/** Muse取込の保留・仮登録の解消（例外処理）。自動本登録が通常経路で、ここは人が確認するときだけ。一覧は要点のみ、操作は項目を開いた詳細で行う */
export function MuseHeldPanel({ rows }: { rows: MuseHeldRow[] }) {
  const { profile } = useApp();
  const [open, setOpen] = useState<MuseDetail | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  if (profile.isAdmin !== true || rows.length === 0) return null;

  const openRow = (r: MuseHeldRow) => start(async () => {
    setMsg("");
    const d = await loadMuseDetailAction({ proposalId: r.proposalId, actor: profile.id });
    if (d.ok) { setOpen(d.detail); setEdits({}); } else setMsg(d.error);
  });
  const act = (decision: string) => open && start(async () => {
    const r = await resolveMuseAction({ proposalId: open.proposalId, decision, actor: profile.id, ...(decision === "approve_with_edits" ? { edits } : {}) });
    setMsg(r.ok ? OUTCOME[r.outcome] ?? "完了しました" : r.error);
    if (r.ok) setOpen(null);
  });

  return (
    <section className="mb-3 rounded-lg border p-2" data-testid="muse-held-panel">
      <h2 className="text-sm font-semibold">Museの保留・仮登録（{rows.length}件）</h2>
      <ul className="divide-y">
        {rows.map((r) => (
          <li key={r.proposalId}>
            <button type="button" className="w-full py-2 text-left text-sm" onClick={() => openRow(r)} disabled={pending}>
              <span className="font-medium">{r.itemLabel || "（名称なし）"}</span>
              <span className="ml-2 text-xs text-muted-foreground">{r.decision === "tentative" ? "仮登録" : "保留"}{r.lotteryId ? "・登録済みの抽選あり" : ""}</span>
            </button>
          </li>
        ))}
      </ul>
      {msg && <p className="mt-1 text-xs" role="status">{msg}</p>}
      {open && (
        <div className="mt-2 space-y-2 rounded border p-2 text-sm" data-testid="muse-held-detail">
          <p className="font-medium">{open.itemLabel}</p>
          {open.match.candidateLotteryId || open.match.dedupeKeyLotteryId ? (
            <p className="text-xs text-danger" data-testid="muse-held-match">登録済みの抽選と一致しています（{open.match.candidateLotteryId ? "候補に紐付け済み" : "重複キー一致"}）。承認しても再登録されません。</p>
          ) : null}
          <p className="text-xs">保留理由: {open.heldReasons.length ? open.heldReasons.join("、") : "検査は通過（自動本登録の停止中・複数商品など。理由コードなし）"}</p>
          <ul className="space-y-1">
            {open.fields.map((f) => (
              <li key={f.key} className="text-xs">
                <span className="font-medium">{f.key}</span>: {f.value ?? "（不明）"}［{f.basis}］
                {f.quote && <span className="block text-muted-foreground">引用: {f.quote}</span>}
                {f.evidenceUrl && <a className="block break-all underline" href={f.evidenceUrl} target="_blank" rel="noreferrer noopener">{f.evidenceUrl}</a>}
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-1 gap-1">
            {EDITABLE.map((k) => (
              <label key={k} className="text-xs">{k}（修正する場合のみ）
                <input className="mt-0.5 w-full rounded border px-2 py-1 text-sm" value={edits[k] ?? ""} onChange={(e) => setEdits((s) => ({ ...s, [k]: e.target.value }))} maxLength={400} />
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={pending} onClick={() => act("approve_with_edits")}>承認して登録</Button>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => act("hold")}>保留</Button>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => act("reject")}>却下</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(null)}>閉じる</Button>
          </div>
        </div>
      )}
    </section>
  );
}
