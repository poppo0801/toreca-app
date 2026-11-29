"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { linkProposalAction, prepareConfirmAction, saveProposalLotteryAction } from "@/app/(app)/lotteries/candidates/confirm-actions";
import { Button } from "@/components/ui/button";
import { LotteryFormDialog } from "@/components/lottery-form";
import type { LotteryDraft } from "@/lib/lottery-match";
import type { ConfirmCheck } from "@/lib/server/proposals/confirm";

/**
 * 人が確定する登録案（半自動運用の準備・PILOT_READINESS §3。既定OFF）。登録案の詳細の中に置く。
 * 「確定へ」で確定の直前の検査（現行の版・候補の状態・照合・照合の後に増えた似た抽選）を行い、結果に応じて
 *  - 既存に結び付け（照合先として表示した抽選だけ）
 *  - 新規に登録（既存の登録フォーム。AIが既存と同じと判断しているときなどは、別の機会であることの確認が要る）
 * を選ぶ。除外・保留は既存の候補の除外・登録案のレビューを使う。自動では何も登録しない。
 */
export function ProposalConfirm({ proposalId, version, candidateId }: { proposalId: string; version: number; candidateId: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [check, setCheck] = useState<ConfirmCheck | null>(null);
  const [draft, setDraft] = useState<LotteryDraft | null>(null);
  const [ack, setAck] = useState(false);
  const [form, setForm] = useState(false);
  const [msg, setMsg] = useState("");

  const prepare = () =>
    start(async () => {
      setMsg("");
      const r = await prepareConfirmAction({ proposalId, version });
      if (!r.ok) {
        setMsg(r.error);
        if (r.check) setCheck(r.check);
        return;
      }
      setCheck(r.check);
      setDraft(r.draft);
      setAck(false);
    });
  const link = (lotteryId: string) =>
    start(async () => {
      const r = await linkProposalAction({ proposalId, version, lotteryId, ack });
      setMsg(r.ok ? "既存の抽選に結び付けました" : r.error);
      if (r.ok) router.refresh();
    });
  // 新規の登録: 登録フォームの保存を、確定の経路に差し替える（保存の直前にサーバー側で版・候補・照合・最新の抽選との重複を確かめる。候補の記録・レビューの記録も同じ処理の中）
  const saveOverride = async (input: Parameters<typeof saveProposalLotteryAction>[0]["input"]) => saveProposalLotteryAction({ proposalId, version, input, ack });
  const onSaved = (lotteryId: string | null) => {
    setForm(false);
    if (!lotteryId) return;
    setMsg("登録しました");
    router.refresh();
  };

  const target = check?.identity.targetId && !check.identity.targetId.startsWith("p:") ? check.identity.targetId : null;
  const ackNeeded = (check?.needsAck.length ?? 0) > 0;
  return (
    <div className="mt-1.5 rounded border border-border p-1.5" data-testid="proposal-confirm">
      {!check ? (
        <Button size="sm" disabled={busy} onClick={prepare} data-testid="proposal-confirm-open">
          確定へ
        </Button>
      ) : (
        <div className="space-y-1 text-xs">
          <p>
            照合: <span className="font-medium">{check.identity.label}</span>
            {check.items > 1 && <span className="text-muted-foreground">（この投稿の {check.items} 件の機会のうちの1件。機会ごとに確定します）</span>}
            {!check.identity.verified && !check.identity.pending ? "（根拠が未確認）" : ""}
          </p>
          {check.blockers.map((b) => (
            <p key={b} className="text-danger" data-testid="proposal-confirm-blocker">
              {b}
            </p>
          ))}
          {check.needsAck.map((b) => (
            <p key={b} className="text-warn" data-testid="proposal-confirm-ack-reason">
              {b}
            </p>
          ))}
          {check.ok && ackNeeded && (
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="proposal-confirm-ack" />
              確認しました
            </label>
          )}
          {check.ok && (
            <div className="flex flex-wrap justify-end gap-1.5">
              {target && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => link(target)} data-testid="proposal-confirm-link">
                  既存に結び付け
                </Button>
              )}
              {check.newSince.map((x) => (
                <Button key={x.id} size="sm" variant="outline" disabled={busy || !ack} onClick={() => link(x.id)} data-testid="proposal-confirm-link-new">
                  <a className="underline" href={`/lotteries?focus=${x.id}`} onClick={(e) => e.stopPropagation()}>
                    似た抽選
                  </a>
                  に結び付け
                </Button>
              ))}
              <Button size="sm" disabled={busy || !draft || (ackNeeded && !ack)} onClick={() => setForm(true)} data-testid="proposal-confirm-create">
                新規に登録
              </Button>
            </div>
          )}
        </div>
      )}
      {msg && <p className="mt-1 text-xs" data-testid="proposal-confirm-msg">{msg}</p>}
      {form && draft && <LotteryFormDialog key={`pc-${proposalId}`} candidateId={candidateId} open lottery={null} onOpenChange={(v) => !v && setForm(false)} prefill={{ draft, runId: null }} onSaved={(id) => onSaved(id ?? null)} saveOverride={saveOverride} />}
    </div>
  );
}
