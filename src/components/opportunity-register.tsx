"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { linkProposalAction, prepareConfirmAction, saveProposalLotteryAction } from "@/app/(app)/lotteries/candidates/confirm-actions";
import { LotteryFormDialog } from "@/components/lottery-form";
import { Button } from "@/components/ui/button";
import type { LotteryDraft } from "@/lib/lottery-match";
import type { ConfirmCheck } from "@/lib/server/proposals/confirm";

/**
 * 1つの応募機会の「確認・登録」。新方式の解析結果を登録フォームに入れて開く。
 * 確かめることがあるとき（登録済みの抽選と同じかもしれない など）だけ、先に短く見せて選んでもらう。保存の直前にもサーバーで重複を確かめる。
 */
export function OpportunityRegister({ proposalId, version, candidateId, onDone }: { proposalId: string; version: number; candidateId: string; onDone?: () => void }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [check, setCheck] = useState<ConfirmCheck | null>(null);
  const [draft, setDraft] = useState<LotteryDraft | null>(null);
  const [form, setForm] = useState(false);
  const [ack, setAck] = useState(false);
  const [msg, setMsg] = useState("");

  const open = () =>
    start(async () => {
      setMsg("");
      setAck(false);
      const r = await prepareConfirmAction({ proposalId, version });
      if (!r.ok) return setMsg(r.error);
      if (!r.check.ok) return setMsg(r.check.blockers[0] ?? "登録できません");
      setDraft(r.draft);
      if (r.check.needsAck.length) setCheck(r.check);
      else setForm(true);
    });
  const done = (m: string) => {
    setMsg(m);
    setCheck(null);
    setForm(false);
    router.refresh();
    onDone?.();
  };
  const link = (lotteryId: string) =>
    start(async () => {
      const r = await linkProposalAction({ proposalId, version, lotteryId, ack: true });
      if (r.ok) done("登録済みの抽選に結び付けました");
      else setMsg(r.error);
    });
  const target = check?.identity.targetId && !check.identity.targetId.startsWith("p:") ? check.identity.targetId : null;
  const links = [...new Set([...(target ? [target] : []), ...(check?.newSince.map((x) => x.id) ?? [])])];

  return (
    <div className="min-w-0 space-y-1.5" data-testid="opportunity-register">
      {!check && (
        <div className="flex justify-end">
          <Button size="sm" disabled={busy} onClick={open} data-testid="candidate-register">
            確認・登録
          </Button>
        </div>
      )}
      {check && (
        <div className="space-y-1.5 rounded-md border border-warn/50 p-2 text-xs" data-testid="opportunity-ack">
          {check.needsAck.map((b) => (
            <p key={b} className="text-warn">
              {b}
            </p>
          ))}
          <div className="flex flex-wrap justify-end gap-1.5">
            {links.map((id) => (
              <span key={id} className="flex items-center gap-1">
                <a className="px-1 underline" href={`/lotteries?focus=${id}`}>
                  その抽選を見る
                </a>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => link(id)}>
                  同じ抽選として結び付け
                </Button>
              </span>
            ))}
            <Button size="sm" disabled={busy || !draft} onClick={() => { setAck(true); setForm(true); }} data-testid="opportunity-create">
              別の抽選として登録
            </Button>
          </div>
        </div>
      )}
      {msg && (
        <p className="text-right text-xs text-muted-foreground" role="status">
          {msg}
        </p>
      )}
      {form && draft && (
        <LotteryFormDialog
          key={`op-${proposalId}`}
          candidateId={candidateId}
          open
          lottery={null}
          onOpenChange={(v) => !v && setForm(false)}
          prefill={{ draft, runId: null }}
          onSaved={(id) => (id ? done("登録しました") : setForm(false))}
          saveOverride={async (input) => saveProposalLotteryAction({ proposalId, version, input, ack })}
        />
      )}
    </div>
  );
}
