"use client";

import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuthSWR } from "@/lib/api/swr";
import { documentTypeLabel } from "@/lib/documents/kind";

/** 開いて中身を見るもの。授業中に先生が、答案・書類を画面を離れずに確かめる */
export type PreviewTarget =
  | { kind: "essay"; id: string }
  | { kind: "document"; id: string };

interface EssayDetail {
  topic?: string;
  targetUniversity?: string;
  targetFaculty?: string;
  submittedAt?: string;
  ocrText?: string;
  scores?: { total?: number };
  feedback?: {
    goodPoints?: string[];
    improvements?: string[];
    scoreMaximum?: number;
  };
}

interface DocumentDetail {
  type?: string;
  customName?: string;
  question?: string;
  universityName?: string;
  facultyName?: string;
  content?: string;
}

/** 答案・書類の中身を読むだけの窓（書き換えない） */
export function SubmissionPreviewDialog({
  studentId,
  target,
  onClose,
}: {
  studentId: string;
  target: PreviewTarget | null;
  onClose: () => void;
}) {
  const base = `/api/admin/students/${studentId}`;
  const essay = useAuthSWR<EssayDetail>(
    target?.kind === "essay" ? `${base}/essays/${target.id}` : null
  );
  const doc = useAuthSWR<DocumentDetail>(
    target?.kind === "document" ? `${base}/documents/${target.id}` : null
  );
  const loading =
    target?.kind === "essay"
      ? essay.isLoading && !essay.data
      : doc.isLoading && !doc.data;
  const failed = target?.kind === "essay" ? essay.error : doc.error;

  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        {loading ? (
          <>
            <DialogHeader>
              <DialogTitle>読み込み中</DialogTitle>
            </DialogHeader>
            <Loader2 className="text-muted-foreground size-5 animate-spin" />
          </>
        ) : failed ? (
          <DialogHeader>
            <DialogTitle>読み込めませんでした</DialogTitle>
          </DialogHeader>
        ) : target?.kind === "essay" && essay.data ? (
          <EssayBody data={essay.data} />
        ) : target?.kind === "document" && doc.data ? (
          <DocumentBody data={doc.data} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function List({ title, items }: { title: string; items?: string[] }) {
  if (!items?.length) return null;
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-bold">{title}</h3>
      <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </section>
  );
}

function EssayBody({ data }: { data: EssayDetail }) {
  const e = data;
  const total = e.scores?.total;
  const max = e.feedback?.scoreMaximum ?? 50;
  const date = e.submittedAt ? new Date(e.submittedAt) : null;
  return (
    <>
      <DialogHeader>
        <DialogTitle className="leading-snug">
          {e.topic || "小論文"}
        </DialogTitle>
        <p className="text-muted-foreground text-sm">
          {[e.targetUniversity, e.targetFaculty].filter(Boolean).join(" ")}
          {date && !Number.isNaN(date.getTime())
            ? `・${date.toLocaleDateString("ja-JP")}`
            : ""}
          {typeof total === "number" ? `・${total} / ${max}点` : ""}
        </p>
      </DialogHeader>
      <section className="space-y-1">
        <h3 className="text-sm font-bold">答案</h3>
        <p className="bg-muted/60 rounded-lg px-4 py-3 text-sm leading-loose whitespace-pre-wrap">
          {e.ocrText || "本文がありません"}
        </p>
      </section>
      <List title="よかったところ" items={e.feedback?.goodPoints} />
      <List title="直すところ" items={e.feedback?.improvements} />
    </>
  );
}

function DocumentBody({ data }: { data: DocumentDetail }) {
  const content = data.content ?? "";
  return (
    <>
      <DialogHeader>
        <DialogTitle>{documentTypeLabel(data)}</DialogTitle>
        <p className="text-muted-foreground text-sm">
          {[data.universityName, data.facultyName].filter(Boolean).join(" ")}
          {`・${content.length}字`}
        </p>
      </DialogHeader>
      {data.question && (
        <p className="bg-muted/60 rounded-lg px-4 py-2 text-sm">
          {data.question}
        </p>
      )}
      <p className="text-sm leading-loose whitespace-pre-wrap">
        {content || "まだ書いていません"}
      </p>
    </>
  );
}
