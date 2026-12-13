"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useAuth } from "@/contexts/AuthContext";
import { SessionLifecycleBar } from "@/components/admin/SessionLifecycleBar";
import { StudentRecordingController } from "@/components/student/StudentRecordingController";
import type { Session } from "@/lib/types/session";

/**
 * 授業の録音の持ち主。
 *
 * 録音（MediaRecorder）は部品が外れると止まり、録った音も捨てられる。授業の画面に直に
 * 置くと、録音中に別の画面へ移っただけで黙って消え、通話の画面と授業の画面の両方に置くと
 * 二重に録る。そこで録音の部品はアプリの外側（Providers）で授業ごとに1つだけ持ち、
 * 画面には「置き場」（LessonRecorderSlot）だけを置く。部品の DOM は置き場から置き場へ
 * 付け替えるだけで、作り直さない（作り直すと録音が止まる）。
 *
 * 授業の画面を離れても、録音中・保存中の間は残し、アプリ上部の帯（AppLayout の置き場）に出す。
 */

type Role = "teacher" | "student";

export interface LessonRecorderClaim {
  sessionId: string;
  role: Role;
  /** 講師: 授業の画面が持っている最新の授業 */
  session?: Session;
  onSessionUpdate?: (s: Session) => void;
  /** 講師: 「授業を開始」を出すか */
  allowStart?: boolean;
  /** 生徒: 参加の案内に出す先生の名前 */
  teacherName?: string;
}

interface Entry {
  key: string;
  sessionId: string;
  role: Role;
  session?: Session;
  allowStart: boolean;
  teacherName?: string;
  claims: number;
  busy: boolean;
  /** 部品を描く先。一度作ったら替えない（替えると部品が作り直されて録音が止まる） */
  node: HTMLDivElement;
}

type SlotKind = "dock" | "page" | "layout";
interface SlotReg {
  kind: SlotKind;
  /** dock（全画面の通話）・page の置き場はその授業だけ、layout の置き場は録音中・保存中のどの授業も受ける */
  key?: string;
  el: HTMLElement;
}

interface Ctx {
  claim: (c: LessonRecorderClaim) => () => void;
  update: (c: LessonRecorderClaim) => void;
  registerSlot: (s: SlotReg) => () => void;
}

const LessonRecorderContext = createContext<Ctx | null>(null);

const keyOf = (role: Role, sessionId: string) => `${role}:${sessionId}`;

export function LessonRecorderProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const slotsRef = useRef<SlotReg[]>([]);
  const [slotsVersion, setSlotsVersion] = useState(0);
  const holderRef = useRef<HTMLDivElement>(null);
  /** 画面から渡された「授業が変わった」の受け手。描き直しを起こさないよう ref に持つ */
  const pageCallbacks = useRef<
    Record<string, ((s: Session) => void) | undefined>
  >({});

  // ログインし直したら前の人の録音部品を残さない
  const uid = user?.uid;
  const [prevUid, setPrevUid] = useState(uid);
  if (prevUid !== uid) {
    setPrevUid(uid);
    setEntries({});
  }

  const claim = useCallback((c: LessonRecorderClaim) => {
    const key = keyOf(c.role, c.sessionId);
    // 授業の受け手（授業の画面）だけが受け手を置く。小窓の通話は受け手を持たないので上書きしない
    const cb = c.onSessionUpdate;
    if (cb) pageCallbacks.current[key] = cb;
    setEntries((prev) => {
      const cur = prev[key];
      return {
        ...prev,
        [key]: cur
          ? {
              ...cur,
              claims: cur.claims + 1,
              // 受け手を持つ画面の授業を正とし、持たない側（小窓）は空のときだけ入れる
              session: cb
                ? (c.session ?? cur.session)
                : (cur.session ?? c.session),
              allowStart: c.allowStart ?? cur.allowStart,
              teacherName: c.teacherName ?? cur.teacherName,
            }
          : {
              key,
              sessionId: c.sessionId,
              role: c.role,
              session: c.session,
              allowStart: c.allowStart ?? true,
              teacherName: c.teacherName,
              claims: 1,
              busy: false,
              node: document.createElement("div"),
            },
      };
    });
    return () => {
      if (cb && pageCallbacks.current[key] === cb)
        pageCallbacks.current[key] = undefined;
      setEntries((prev) => {
        const cur = prev[key];
        return cur
          ? { ...prev, [key]: { ...cur, claims: cur.claims - 1 } }
          : prev;
      });
    };
  }, []);

  const update = useCallback((c: LessonRecorderClaim) => {
    const key = keyOf(c.role, c.sessionId);
    if (c.onSessionUpdate) pageCallbacks.current[key] = c.onSessionUpdate;
    // 受け手を持たない側（小窓）は、授業の画面が開いている間は授業を書き換えない
    const mayWriteSession = !!c.onSessionUpdate || !pageCallbacks.current[key];
    setEntries((prev) => {
      const cur = prev[key];
      if (!cur) return prev;
      const next = {
        session: mayWriteSession ? (c.session ?? cur.session) : cur.session,
        allowStart: c.allowStart ?? cur.allowStart,
        teacherName: c.teacherName ?? cur.teacherName,
      };
      if (
        next.session === cur.session &&
        next.allowStart === cur.allowStart &&
        next.teacherName === cur.teacherName
      ) {
        return prev;
      }
      return { ...prev, [key]: { ...cur, ...next } };
    });
  }, []);

  const setBusy = useCallback((key: string, busy: boolean) => {
    setEntries((prev) => {
      const cur = prev[key];
      if (!cur || cur.busy === busy) return prev;
      return { ...prev, [key]: { ...cur, busy } };
    });
  }, []);

  const setEntrySession = useCallback((key: string, s: Session) => {
    setEntries((prev) => {
      const cur = prev[key];
      return cur ? { ...prev, [key]: { ...cur, session: s } } : prev;
    });
    pageCallbacks.current[key]?.(s);
  }, []);

  const registerSlot = useCallback((s: SlotReg) => {
    slotsRef.current = [...slotsRef.current, s];
    setSlotsVersion((v) => v + 1);
    return () => {
      slotsRef.current = slotsRef.current.filter((x) => x !== s);
      setSlotsVersion((v) => v + 1);
    };
  }, []);

  // 画面の要求が無く、録音中・保存中でもない部品を外す。画面の付け替え（外して
  // すぐ付ける）で消さないよう、次の一巡まで待ってから確かめる
  const entriesRef = useRef(entries);
  useEffect(() => {
    entriesRef.current = entries;
    const idle = Object.values(entries).filter((e) => e.claims <= 0 && !e.busy);
    if (idle.length === 0) return;
    const t = setTimeout(() => {
      for (const e of Object.values(entriesRef.current)) {
        if (e.claims <= 0 && !e.busy) e.node.remove();
      }
      setEntries((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const e of Object.values(prev)) {
          if (e.claims <= 0 && !e.busy) {
            delete next[e.key];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 0);
    return () => clearTimeout(t);
  }, [entries]);

  // 部品の DOM を置き場へ付け替える。全画面の通話 > 授業の画面 > アプリ上部の帯（録音中・保存中だけ）> 見えない控え
  useLayoutEffect(() => {
    void slotsVersion;
    for (const e of Object.values(entries)) {
      const own = (kind: SlotKind) =>
        slotsRef.current.find((s) => s.kind === kind && s.key === e.key);
      const page = own("dock") ?? own("page");
      const layout = e.busy
        ? slotsRef.current.find((s) => s.kind === "layout")
        : undefined;
      const target = page?.el ?? layout?.el ?? holderRef.current;
      if (target && e.node.parentElement !== target) target.appendChild(e.node);
    }
  }, [entries, slotsVersion]);

  const ctx = useMemo(
    () => ({ claim, update, registerSlot }),
    [claim, update, registerSlot]
  );

  return (
    <LessonRecorderContext.Provider value={ctx}>
      {children}
      <div ref={holderRef} hidden />
      {Object.values(entries).map((e) =>
        createPortal(
          e.role === "teacher" ? (
            e.session ? (
              <SessionLifecycleBar
                sessionId={e.sessionId}
                session={e.session}
                onSessionUpdate={(s) => setEntrySession(e.key, s)}
                allowStart={e.allowStart}
                bare
                onBusyChange={(b) => setBusy(e.key, b)}
              />
            ) : null
          ) : (
            <StudentRecordingController
              sessionId={e.sessionId}
              teacherName={e.teacherName}
              onBusyChange={(b) => setBusy(e.key, b)}
            />
          ),
          e.node,
          e.key
        )
      )}
    </LessonRecorderContext.Provider>
  );
}

/** 授業の画面が呼ぶ。画面を開いている間、その授業の録音部品を持たせる */
export function useLessonRecorder(c: LessonRecorderClaim | null) {
  const ctx = useContext(LessonRecorderContext);
  const sessionId = c?.sessionId;
  const role = c?.role;
  const latest = useRef(c);
  useLayoutEffect(() => {
    latest.current = c;
  });
  useEffect(() => {
    if (!ctx || !sessionId || !role || !latest.current) return;
    return ctx.claim(latest.current);
  }, [ctx, sessionId, role]);
  const session = c?.session;
  const allowStart = c?.allowStart;
  const teacherName = c?.teacherName;
  useEffect(() => {
    if (!ctx || !latest.current) return;
    ctx.update(latest.current);
  }, [ctx, session, allowStart, teacherName]);
}

/** 録音部品の置き場。sessionId を渡すとその授業の、渡さなければ録音中・保存中の授業の部品が入る */
export function LessonRecorderSlot({
  sessionId,
  role,
  priority,
  className,
}: {
  sessionId?: string;
  role?: Role;
  /** 全画面の通話の置き場は、授業の画面より優先する */
  priority?: "dock";
  className?: string;
}) {
  const ctx = useContext(LessonRecorderContext);
  const ref = useRef<HTMLDivElement>(null);
  const key = sessionId && role ? keyOf(role, sessionId) : undefined;
  useLayoutEffect(() => {
    if (!ctx || !ref.current) return;
    return ctx.registerSlot({
      kind: key ? (priority ?? "page") : "layout",
      key,
      el: ref.current,
    });
  }, [ctx, key, priority]);
  return <div ref={ref} className={className} />;
}
