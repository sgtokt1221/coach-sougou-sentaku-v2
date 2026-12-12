"use client";

import { useEffect, useRef, useState } from "react";
import {
  ref as storageRef,
  uploadBytes,
  getDownloadURL,
} from "firebase/storage";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ImagePlus, X, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { authFetch } from "@/lib/api/client";
import { auth, storage } from "@/lib/firebase/config";
import type {
  ResearchInputAttachment,
  ResearchSessionInputs,
} from "@/lib/types/session";

/**
 * 探究授業中、生徒が端末から テーマ/出典URL/メモ/資料画像 を入力する。
 * テキストはデバウンスで、画像はアップロード後に PATCH /api/sessions/[id]/research-input へ保存し、
 * 講師のセッション画面へライブ反映される（画面遷移なし＝録音が止まらない）。
 */
export function StudentResearchLiveInput({
  sessionId,
  studentUid,
  initial,
  unitLabel,
  unitTitle,
}: {
  sessionId: string;
  studentUid: string;
  initial?: ResearchSessionInputs;
  /** 帯に出す回（第3回）と、その回のテーマ */
  unitLabel?: string;
  unitTitle?: string;
}) {
  const [topic, setTopic] = useState(initial?.topic ?? "");
  const [sourceUrls, setSourceUrls] = useState(
    (initial?.sourceUrls ?? []).join("\n")
  );
  const [memo, setMemo] = useState(initial?.memo ?? "");
  const [attachments, setAttachments] = useState<ResearchInputAttachment[]>(
    initial?.attachments ?? []
  );
  const [uploading, setUploading] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const dirtyRef = useRef(false);

  // テキストはデバウンス保存（初回マウントでは保存しない）。打ち終わる前に画面を離れても、
  // 書きかけを送ってから閉じる（タイマーを消すだけだと最後の入力が残らない）
  const pendingRef = useRef<Partial<ResearchSessionInputs> | null>(null);
  useEffect(() => {
    if (!dirtyRef.current) {
      dirtyRef.current = true;
      return;
    }
    pendingRef.current = {
      topic,
      memo,
      sourceUrls: sourceUrls
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    };
    const t = setTimeout(() => {
      const body = pendingRef.current;
      pendingRef.current = null;
      if (body) void patch(body);
    }, 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic, memo, sourceUrls]);
  // ページごと閉じるときは非同期でトークンを取りに行けないので、控えておいた
  // トークンで keepalive の fetch を投げる（画面の中の移動は通常の保存でよい）
  const tokenRef = useRef<string | null>(null);
  useEffect(() => {
    const keep = () =>
      auth?.currentUser
        ?.getIdToken()
        .then((t) => (tokenRef.current = t))
        .catch(() => {});
    keep();
    const timer = window.setInterval(keep, 10 * 60_000);
    const onPageHide = () => {
      const body = pendingRef.current;
      if (!body || !tokenRef.current) return;
      pendingRef.current = null;
      fetch(`/api/sessions/${sessionId}/research-input`, {
        method: "PATCH",
        keepalive: true,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenRef.current}` },
        body: JSON.stringify(body),
      }).catch(() => {});
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", onPageHide);
      const body = pendingRef.current;
      pendingRef.current = null;
      if (body) void patch(body);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function patch(body: Partial<ResearchSessionInputs>) {
    try {
      const res = await authFetch(`/api/sessions/${sessionId}/research-input`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error();
      setSavedAt(Date.now());
    } catch {
      /* 失敗は静かに（次回入力で再送される） */
    }
  }

  async function onPickImages(files: FileList | null) {
    if (!files || !storage) return;
    setUploading(true);
    try {
      const next = [...attachments];
      for (const f of Array.from(files).slice(0, 6 - attachments.length)) {
        if (!f.type.startsWith("image/")) continue;
        const ext = (f.type.split("/")[1] ?? "jpg").toLowerCase();
        const path = `essays/${studentUid}/research/${sessionId}/${Date.now()}-${next.length}.${ext}`;
        const r = storageRef(storage, path);
        await uploadBytes(r, f, { contentType: f.type });
        const url = await getDownloadURL(r);
        next.push({ url, mediaType: f.type, name: f.name });
      }
      setAttachments(next);
      await patch({ attachments: next });
      toast.success("資料をアップロードしました");
    } catch {
      toast.error("資料のアップロードに失敗しました");
    } finally {
      setUploading(false);
    }
  }

  function removeAttachment(i: number) {
    const next = attachments.filter((_, j) => j !== i);
    setAttachments(next);
    void patch({ attachments: next });
  }

  return (
    <main className="bg-card overflow-hidden rounded-2xl">
      <div className="flex items-baseline gap-3 bg-teal-700 px-4 py-2.5 text-white sm:px-5">
        {unitLabel && (
          <span className="shrink-0 text-sm font-bold opacity-90">
            {unitLabel}
          </span>
        )}
        <span className="flex-1 font-bold">{unitTitle ?? "今日の探究"}</span>
        {savedAt && <span className="text-sm opacity-90">保存済み</span>}
      </div>
      <div className="space-y-4 p-4 sm:p-5">
        <div className="space-y-1.5">
          <Label htmlFor="research-topic" className="text-sm font-bold">
            今日話すこと
          </Label>
          <Input
            id="research-topic"
            className="h-12 text-base"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="research-sources" className="text-sm font-bold">
            出典のURL
          </Label>
          <Textarea
            id="research-sources"
            rows={3}
            value={sourceUrls}
            onChange={(e) => setSourceUrls(e.target.value)}
            placeholder={"https://www.example.ac.jp/...\nhttps://..."}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="research-memo" className="text-sm font-bold">
            メモ
          </Label>
          <Textarea
            id="research-memo"
            rows={4}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1 text-sm font-bold">資料の写真</span>
          {attachments.map((a, i) => (
            <span
              key={i}
              className="bg-muted flex h-10 items-center gap-1 rounded-lg pr-1 pl-3 text-sm"
            >
              <span className="max-w-32 truncate">{a.name}</span>
              <button
                type="button"
                aria-label={`${a.name} を外す`}
                className="hover:bg-background flex size-8 items-center justify-center rounded-md"
                onClick={() => removeAttachment(i)}
              >
                <X className="size-4" />
              </button>
            </span>
          ))}
          <label className="hover:bg-muted inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm">
            {uploading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ImagePlus className="size-4" />
            )}
            写真を足す
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              disabled={uploading || attachments.length >= 6}
              onChange={(e) => onPickImages(e.target.files)}
            />
          </label>
        </div>
      </div>
    </main>
  );
}
