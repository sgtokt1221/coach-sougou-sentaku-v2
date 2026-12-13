"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useAuthSWR } from "@/lib/api/swr";
import { cn } from "@/lib/utils";
import { todayJst } from "@/lib/sessions/schedule";
import { SkillRankPanel } from "@/components/skill-check/SkillRankPanel";
import { WeaknessList } from "@/components/dashboard/WeaknessList";
import type { StudentProfile } from "@/lib/types/user";
import type { StudentRankResponse } from "@/lib/types/rank";

/** 授業の画面の左の欄・初回の中身に使う、本人の資料 */
export interface LessonSideData {
  essays: {
    id: string;
    topic: string;
    submittedAt: string | null;
    total: number | null;
    max: number;
    rank: string | null;
    improvements: string[];
  }[];
  documents: {
    id: string;
    label: string;
    universityName: string;
    facultyName: string;
    updatedAt: string | null;
    versionCount: number;
    snippet: string;
    total: number | null;
    max: number | null;
  }[];
  selfAnalysis: {
    statement: string;
    strengths: string[];
    values: string[];
    interests: string[];
    goal: string;
  } | null;
}

interface ResolvedUniversity {
  universityId: string;
  facultyId: string;
  universityName: string;
  facultyName: string;
  admissionPolicy?: string;
  schedule?: {
    applicationStart: string;
    applicationEnd: string;
    examDate: string;
  };
}

function md(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 左の欄と初回の中身が使う資料をまとめて読む */
export function useLessonSide(enabled: boolean) {
  const { userProfile } = useAuth();
  const targets =
    (userProfile as StudentProfile | null)?.targetUniversities ?? [];
  const side = useAuthSWR<LessonSideData>(
    enabled ? "/api/student/lesson-side" : null
  );
  const unis = useAuthSWR<{ resolved?: ResolvedUniversity[] }>(
    enabled && targets.length > 0
      ? `/api/universities/resolve?ids=${targets.join(",")}`
      : null
  );
  const rank = useAuthSWR<StudentRankResponse>(
    enabled ? "/api/student/rank" : null
  );
  return {
    data: side.data ?? null,
    universities: unis.data?.resolved ?? [],
    rank: rank.data ?? null,
  };
}

type Side = ReturnType<typeof useLessonSide>;
type TabKey =
  | "coach"
  | "universities"
  | "documents"
  | "essays"
  | "rank"
  | "self";

const TAB_LABEL: Record<TabKey, string> = {
  coach: "AIコーチ",
  universities: "志望校",
  documents: "書類",
  essays: "添削",
  rank: "ランク",
  self: "自己分析",
};

/**
 * 授業の画面の左の欄。先生が何も出していなくても、自分の志望校・書類・添削・ランク・自己分析を見られる。
 * 先生が問題を出すと先頭に AI コーチが増えて、そこが開く。中身の無いタブは出さない。
 */
export function StudentLessonSide({
  side,
  coach,
  coachKey,
}: {
  side: Side;
  /** 先生が問題を出している間の AI コーチ（無ければ null） */
  coach: ReactNode | null;
  /** 問題が変わったら AI コーチを開き直すための目印 */
  coachKey: string | null;
}) {
  const { data, universities, rank } = side;
  const hasRank =
    (rank?.essay.practiceCount ?? 0) > 0 ||
    (rank?.interview.practiceCount ?? 0) > 0;
  const tabs: TabKey[] = [
    ...(coach ? (["coach"] as const) : []),
    ...(universities.length > 0 ? (["universities"] as const) : []),
    ...((data?.documents.length ?? 0) > 0 ? (["documents"] as const) : []),
    ...((data?.essays.length ?? 0) > 0 ? (["essays"] as const) : []),
    ...(hasRank ? (["rank"] as const) : []),
    ...(data?.selfAnalysis ? (["self"] as const) : []),
  ];
  const [picked, setPicked] = useState<TabKey | null>(null);
  // 先生が問題を出したら AI コーチを開く（問題ごとに1回）
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  if (coachKey && coachKey !== openedFor) {
    setOpenedFor(coachKey);
    setPicked("coach");
  }

  if (tabs.length === 0) return null;
  const active = picked && tabs.includes(picked) ? picked : tabs[0];

  return (
    <aside className="bg-card flex min-h-0 flex-col overflow-hidden rounded-2xl md:sticky md:top-4 md:max-h-[calc(100dvh-2rem)]">
      <div
        role="tablist"
        className="bg-muted/70 grid grid-cols-3 gap-1 p-1.5 xl:flex"
      >
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={t === active}
            onClick={() => setPicked(t)}
            className={cn(
              "h-10 min-w-0 flex-1 cursor-pointer rounded-lg px-1 text-sm whitespace-nowrap",
              t === active
                ? "bg-card font-bold"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        {/* AI コーチは閉じても書きかけ・やりとりを失わないよう、隠すだけにする */}
        {coach && <div hidden={active !== "coach"}>{coach}</div>}
        {active === "universities" && (
          <UniversitiesTab universities={universities} />
        )}
        {active === "documents" && data && (
          <DocumentsTab docs={data.documents} />
        )}
        {active === "essays" && data && <EssaysTab essays={data.essays} />}
        {active === "rank" && rank && <RankTab rank={rank} />}
        {active === "self" && data?.selfAnalysis && (
          <SelfTab self={data.selfAnalysis} />
        )}
      </div>
    </aside>
  );
}

function scoreTone(total: number, max: number) {
  const r = total / max;
  if (r >= 0.6) return "bg-teal-50 text-teal-800";
  return "bg-amber-50 text-amber-800";
}

function UniversitiesTab({
  universities,
}: {
  universities: ResolvedUniversity[];
}) {
  // 志望校ごとに、アドミッションポリシーを省かず全文出す
  return (
    <div className="space-y-2">
      {universities.map((u) => (
        <div
          key={`${u.universityId}:${u.facultyId}`}
          className="bg-muted/60 space-y-2 rounded-xl p-3.5"
        >
          <div className="font-bold">
            {u.universityName} {u.facultyName}
          </div>
          {u.admissionPolicy && (
            <div className="bg-card rounded-lg p-3 text-sm leading-relaxed">
              <div className="mb-0.5 font-bold">アドミッションポリシー</div>
              <p className="whitespace-pre-wrap">{u.admissionPolicy}</p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function DocumentsTab({ docs }: { docs: LessonSideData["documents"] }) {
  const [first, ...rest] = docs;
  const title = (d: (typeof docs)[number]) =>
    `${d.label}${d.versionCount > 1 ? ` 第${d.versionCount}稿` : ""}`;
  return (
    <div className="space-y-2">
      <div className="bg-muted/60 space-y-2 rounded-xl p-3.5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-bold">
            {title(first)}
          </span>
          {first.total != null && first.max && (
            <span
              className={cn(
                "rounded-md px-2 font-bold",
                scoreTone(first.total, first.max)
              )}
            >
              {first.total}点
            </span>
          )}
        </div>
        <div className="text-muted-foreground text-sm">
          {[first.universityName, first.facultyName].filter(Boolean).join(" ")}
          {first.updatedAt ? `・${md(first.updatedAt)}` : ""}
        </div>
        {first.snippet && (
          <p className="bg-card rounded-lg p-3 text-sm leading-relaxed">
            {first.snippet}
            {first.snippet.length >= 160 ? "…" : ""}
          </p>
        )}
        <Link
          href={`/student/documents/${first.id}`}
          target="_blank"
          rel="noopener"
          className="text-primary inline-flex items-center gap-0.5 text-sm font-bold"
        >
          全文を見る
          <ChevronRight className="size-4" />
        </Link>
      </div>
      {rest.map((d) => (
        <Link
          key={d.id}
          href={`/student/documents/${d.id}`}
          target="_blank"
          rel="noopener"
          className="bg-muted/60 hover:bg-muted flex min-h-12 items-center gap-2 rounded-xl px-3.5"
        >
          <span className="min-w-0 flex-1 truncate font-bold">{title(d)}</span>
          <span className="text-muted-foreground text-sm">
            {md(d.updatedAt)}
          </span>
          {d.total != null && d.max && (
            <span
              className={cn(
                "rounded-md px-2 font-bold",
                scoreTone(d.total, d.max)
              )}
            >
              {d.total}点
            </span>
          )}
        </Link>
      ))}
    </div>
  );
}

function EssaysTab({ essays }: { essays: LessonSideData["essays"] }) {
  const [first, ...rest] = essays;
  const badge = (e: (typeof essays)[number]) =>
    e.total != null && (
      <span
        className={cn("rounded-md px-2 font-bold", scoreTone(e.total, e.max))}
      >
        {e.rank ? `${e.rank} ` : ""}
        {e.total}点
      </span>
    );
  return (
    <div className="space-y-2">
      <div className="bg-muted/60 space-y-2 rounded-xl p-3.5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-bold">
            {first.topic}
          </span>
          {badge(first)}
        </div>
        <div className="text-muted-foreground text-sm">
          {md(first.submittedAt)}
        </div>
        {first.improvements.length > 0 && (
          <div className="bg-card space-y-1 rounded-lg p-3 text-sm leading-relaxed">
            <div className="font-bold">直すところ</div>
            <ul className="list-disc space-y-1 pl-4">
              {first.improvements.map((t, i) => (
                <li key={i} className="line-clamp-3">
                  {t}
                </li>
              ))}
            </ul>
          </div>
        )}
        <Link
          href={`/student/essay/${first.id}`}
          target="_blank"
          rel="noopener"
          className="text-primary inline-flex items-center gap-0.5 text-sm font-bold"
        >
          添削の全文を見る
          <ChevronRight className="size-4" />
        </Link>
      </div>
      {rest.map((e) => (
        <Link
          key={e.id}
          href={`/student/essay/${e.id}`}
          target="_blank"
          rel="noopener"
          className="bg-muted/60 hover:bg-muted flex min-h-12 items-center gap-2 rounded-xl px-3.5"
        >
          <span className="min-w-0 flex-1 truncate font-bold">{e.topic}</span>
          <span className="text-muted-foreground text-sm">
            {md(e.submittedAt)}
          </span>
          {badge(e)}
        </Link>
      ))}
    </div>
  );
}

function RankTab({ rank }: { rank: StudentRankResponse }) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <SkillRankPanel
          minimal
          label="小論文"
          rank={rank.essay.compositeRank}
          score={rank.essay.compositeScore}
          maxScore={50}
          aggregate={rank.essay}
        />
        <SkillRankPanel
          minimal
          label="面接"
          rank={rank.interview.compositeRank}
          score={rank.interview.compositeScore}
          maxScore={40}
          aggregate={rank.interview}
        />
      </div>
      <WeaknessList source="essay" />
      <WeaknessList source="interview" />
    </div>
  );
}

function SelfTab({
  self,
}: {
  self: NonNullable<LessonSideData["selfAnalysis"]>;
}) {
  const rows: [string, string][] = [
    ["強み", self.strengths.join("・")],
    ["大事にしていること", self.values.join("・")],
    ["興味のある分野", self.interests.join("・")],
    ["やりたいこと", self.goal],
  ].filter((r): r is [string, string] => !!r[1]);
  return (
    <div className="space-y-2">
      {self.statement && (
        <p className="bg-muted/60 rounded-xl p-3.5 text-sm leading-relaxed">
          {self.statement}
        </p>
      )}
      {rows.map(([k, v]) => (
        <div key={k} className="bg-muted/60 rounded-xl px-3.5 py-2.5">
          <div className="text-muted-foreground text-sm">{k}</div>
          <div>{v}</div>
        </div>
      ))}
    </div>
  );
}

/** 初回の授業（前回が無い回）に右に出す、志望校の日程と自己分析 */
export function FirstLessonSections({ side }: { side: Side }) {
  const today = todayJst();
  const days = (d: string) =>
    Math.round(
      (Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
        86_400_000
    );
  const rows = side.universities.flatMap((u) => {
    const s = u.schedule;
    if (!s) return [];
    const name = u.universityName;
    const out: { key: string; label: string; when: string; date: string }[] =
      [];
    if (s.applicationEnd && days(s.applicationEnd) >= 0) {
      out.push({
        key: `${u.universityId}:${u.facultyId}:app`,
        label: `${name} 出願`,
        when: s.applicationStart
          ? `${md(s.applicationStart)}〜${md(s.applicationEnd)}`
          : `〜${md(s.applicationEnd)}`,
        date:
          s.applicationStart && days(s.applicationStart) > 0
            ? s.applicationStart
            : s.applicationEnd,
      });
    }
    if (s.examDate && days(s.examDate) >= 0) {
      out.push({
        key: `${u.universityId}:${u.facultyId}:exam`,
        label: `${name} 試験日`,
        when: md(s.examDate),
        date: s.examDate,
      });
    }
    return out;
  });
  rows.sort((a, b) => a.date.localeCompare(b.date));
  const self = side.data?.selfAnalysis ?? null;
  const cells: [string, string][] = self
    ? [
        ["強み", self.strengths.join("・")],
        ["やりたいこと", self.goal || self.interests.join("・")],
      ].filter((c): c is [string, string] => !!c[1])
    : [];
  if (rows.length === 0 && cells.length === 0) return null;
  return (
    <>
      {rows.length > 0 && (
        <section className="px-4 pt-4 sm:px-5">
          <h2 className="mb-1 text-base font-bold">入試まで</h2>
          <div className="divide-y">
            {rows.slice(0, 6).map((r) => (
              <div key={r.key} className="flex min-h-11 items-center gap-2.5">
                <span className="min-w-0 flex-1 truncate">{r.label}</span>
                <span className="text-muted-foreground text-sm">{r.when}</span>
                <span className="rounded-md bg-teal-50 px-2 text-sm font-bold text-teal-800">
                  {days(r.date) === 0 ? "今日" : `あと${days(r.date)}日`}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
      {cells.length > 0 && (
        <section className="px-4 pt-4 sm:px-5">
          <h2 className="mb-2 text-base font-bold">自己分析で書いたこと</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {cells.map(([k, v]) => (
              <div key={k} className="bg-muted/60 rounded-xl px-3.5 py-2.5">
                <div className="text-muted-foreground text-sm">{k}</div>
                <div>{v}</div>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
