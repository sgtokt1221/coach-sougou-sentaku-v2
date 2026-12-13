"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { Maximize2, Minimize2, Minus, Video, X } from "lucide-react";
import { authFetch } from "@/lib/api/client";
import { useAuth } from "@/contexts/AuthContext";
import { CallRoom } from "@/components/call/CallRoom";
import {
  LessonRecorderSlot,
  useLessonRecorder,
} from "@/components/call/LessonRecorderHost";
import { useLessonPresenceBeat } from "@/lib/hooks/useLessonPresence";
import type { CallView } from "@/lib/types/call";
import type { Session } from "@/lib/types/session";
import { cn } from "@/lib/utils";

/**
 * 通話をアプリの中のワイプ（小窓）で持つ。
 *
 * 通話の画面（LiveKitRoom）はアプリの外側に1つだけ置き、画面を移っても作り直さない
 * （作り直すと通話が切れる）。小窓・畳む・全画面は位置と大きさを変えるだけ。
 * 授業の通話なら、その授業の録音も持たせる（通話中に画面を移っても録音を止めない）。
 */

export type DockMode = "mini" | "collapsed" | "full";
type Corner = "tl" | "tr" | "bl" | "br";
const CORNER_KEY = "callDock.corner";

interface DockCtx {
  callId: string | null;
  /** 通話の授業（録音・入室の知らせに使う） */
  sessionId: string | null;
  mode: DockMode;
  openCall: (callId: string, opts?: { mode?: DockMode }) => void;
}

const CallDockContext = createContext<DockCtx>({
  callId: null,
  sessionId: null,
  mode: "mini",
  openCall: () => {},
});

export const useCallDock = () => useContext(CallDockContext);

export function CallDockProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [callId, setCallId] = useState<string | null>(null);
  const [call, setCall] = useState<CallView | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<DockMode>("mini");
  const pathRef = useRef(pathname);
  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);

  const close = useCallback(() => {
    setCallId(null);
    setCall(null);
    setError("");
  }, []);

  // ログインし直したら前の人の通話を残さない
  const uid = user?.uid;
  const [prevUid, setPrevUid] = useState(uid);
  if (prevUid !== uid) {
    setPrevUid(uid);
    setCallId(null);
    setCall(null);
  }

  const openCall = useCallback(
    (id: string, opts?: { mode?: DockMode }) => {
      if (callId === id) {
        setMode(opts?.mode ?? "full");
        return;
      }
      if (
        callId &&
        !window.confirm("いまの通話を抜けて、別の通話に入りますか？")
      ) {
        return;
      }
      setCallId(id);
      setCall(null);
      setError("");
      setMode(opts?.mode ?? "mini");
      void (async () => {
        try {
          const res = await authFetch(`/api/calls/${id}`);
          const data = await res.json();
          if (!res.ok) {
            setError(data.error ?? "通話を開けませんでした");
            return;
          }
          const c = data.call as CallView;
          setCall(c);
          // 授業の通話は、生徒は授業の画面で受ける（板を見ながら話す）
          const isStudent = c.participants.some(
            (p) => p.uid === uid && p.role === "student"
          );
          if (c.sessionId && isStudent && !opts?.mode) {
            const to = `/student/sessions/${c.sessionId}`;
            if (pathRef.current !== to) router.push(to);
          } else if (!c.sessionId && !opts?.mode) {
            setMode("full");
          }
        } catch {
          setError("通話を開けませんでした");
        }
      })();
    },
    [callId, router, uid]
  );

  const sessionId = call?.sessionId ?? null;
  const ctx = useMemo(
    () => ({ callId, sessionId, mode, openCall }),
    [callId, sessionId, mode, openCall]
  );

  return (
    <CallDockContext.Provider value={ctx}>
      {children}
      {callId && (
        <CallDockFrame
          call={call}
          error={error}
          mode={mode}
          setMode={setMode}
          onClose={close}
          viewerUid={uid}
        />
      )}
    </CallDockContext.Provider>
  );
}

/** 授業の通話の間、録音と入室の知らせを持つ（通話の画面とは別に。通話が落ちても録音は残す） */
function DockLessonKeeper({
  sessionId,
  role,
}: {
  sessionId: string;
  role: "teacher" | "student";
}) {
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    if (role !== "teacher") return;
    let stopped = false;
    authFetch(`/api/sessions/${sessionId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        if (!stopped && s) setSession(s as Session);
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [sessionId, role]);
  useLessonRecorder(
    role === "student"
      ? { sessionId, role }
      : session
        ? { sessionId, role, session, allowStart: true }
        : null
  );
  useLessonPresenceBeat(sessionId);
  return null;
}

function readCorner(): Corner {
  // 既定は右下。右上は授業の画面の「授業を開始」「通話を始める」に重なる
  if (typeof window === "undefined") return "br";
  const v = window.localStorage.getItem(CORNER_KEY);
  return v === "tl" || v === "tr" || v === "bl" || v === "br" ? v : "br";
}

function CallDockFrame({
  call,
  error,
  mode,
  setMode,
  onClose,
  viewerUid,
}: {
  call: CallView | null;
  error: string;
  mode: DockMode;
  setMode: (m: DockMode) => void;
  onClose: () => void;
  viewerUid?: string;
}) {
  // 通話を開いてから描くので、最初から端末に残した隅を読める
  const [corner, setCorner] = useState<Corner>(readCorner);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number } | null>(null);

  const moveTo = useCallback((c: Corner) => {
    setCorner(c);
    window.localStorage.setItem(CORNER_KEY, c);
  }, []);

  // 入力欄に触れたとき小窓が重なっていたら、上下反対の隅へよける（iPad で答案を隠さない）
  useEffect(() => {
    if (mode === "full") return;
    const onFocus = (e: FocusEvent) => {
      const t = e.target;
      if (!(t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement))
        return;
      const box = frameRef.current?.getBoundingClientRect();
      if (!box) return;
      const r = t.getBoundingClientRect();
      const overlap =
        box.left < r.right &&
        box.right > r.left &&
        box.top < r.bottom &&
        box.bottom > r.top;
      if (!overlap) return;
      setCorner((c) => {
        const next = ((c[0] === "t" ? "b" : "t") + c[1]) as Corner;
        window.localStorage.setItem(CORNER_KEY, next);
        return next;
      });
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [mode]);

  const isHost = !!call && call.hostUid === viewerUid;
  const isStudent = !!call?.participants.some(
    (p) => p.uid === viewerUid && p.role === "student"
  );
  const lessonRole: "teacher" | "student" | null =
    call?.sessionId && (isHost || isStudent)
      ? isStudent
        ? "student"
        : "teacher"
      : null;

  const top = corner[0] === "t";
  const left = corner[1] === "l";
  const frameStyle =
    mode === "full"
      ? undefined
      : {
          // キーボードで見える範囲がずれても（iOS）、見えている範囲の隅に貼る
          top: top
            ? "calc(var(--vv-offset-top, 0px) + var(--app-safe-top, 0px) + 4.5rem)"
            : `calc(var(--vv-offset-top, 0px) + var(--vvh, 100dvh) - var(--dock-h) - var(--dock-bottom-gap))`,
          ...(left ? { left: "1rem" } : { right: "1rem" }),
          transform: offset
            ? `translate(${offset.x}px, ${offset.y}px)`
            : undefined,
        };

  const onPointerDown = (e: React.PointerEvent) => {
    if (mode !== "mini") return;
    if ((e.target as HTMLElement).closest("button,a,input,textarea")) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    d.moved = true;
    setOffset({ x: dx, y: dy });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      // 押しただけなら全画面にする
      setMode("full");
      return;
    }
    setOffset(null);
    const v = e.clientY < window.innerHeight / 2 ? "t" : "b";
    const h = e.clientX < window.innerWidth / 2 ? "l" : "r";
    moveTo((v + h) as Corner);
  };

  const body = (
    <div
      ref={frameRef}
      data-call-dock={mode}
      style={frameStyle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setOffset(null);
      }}
      className={cn(
        // z-45: 下の帯（z-40）より上、ダイアログ（z-50）・着信（z-70）より下
        "fixed z-[45] overflow-hidden bg-black text-white shadow-2xl",
        // 下の隅は、スマホは下のメニュー、PC は右下の AI コーチの丸より上に置く
        "[--dock-bottom-gap:6rem] lg:[--dock-bottom-gap:9rem]",
        mode === "full" && "inset-0",
        mode === "mini" &&
          "h-(--dock-h) w-44 touch-none rounded-2xl [--dock-h:8rem] sm:w-64 sm:[--dock-h:11rem] [&_.lk-chat]:hidden [&_.lk-control-bar]:hidden [&_.lk-start-audio-button]:!absolute",
        mode === "collapsed" &&
          "h-(--dock-h) w-auto rounded-full [--dock-h:3rem]"
      )}
    >
      {lessonRole && call?.sessionId && (
        <DockLessonKeeper sessionId={call.sessionId} role={lessonRole} />
      )}
      {/* 通話の画面。畳んでも外さない（外すと切れる）。見えなくするだけ */}
      <div
        className={cn(
          "relative",
          mode === "collapsed"
            ? "pointer-events-none absolute size-px overflow-hidden opacity-0"
            : "h-full w-full"
        )}
      >
        {error ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center">
            <p className="text-sm">{error}</p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-white/15 px-3 py-1.5 text-sm"
            >
              閉じる
            </button>
          </div>
        ) : call ? (
          <CallRoom
            call={call}
            isHost={isHost}
            viewerUid={viewerUid}
            onClose={onClose}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm">
            通話に接続しています
          </div>
        )}
      </div>

      {mode === "full" && (
        <div className="absolute top-2 left-2 z-20 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMode("mini")}
            className="flex h-9 items-center gap-1.5 rounded-full bg-white/15 px-3 text-sm font-semibold backdrop-blur hover:bg-white/25"
          >
            <Minimize2 className="size-4" />
            小さくする
          </button>
        </div>
      )}
      {/* 講師は全画面で授業の録音（開始・終了）も触れる。授業の画面にいるときはそちらに出る */}
      {mode === "full" && lessonRole === "teacher" && call?.sessionId && (
        <div className="absolute top-14 right-3 z-20 w-[min(28rem,calc(100%-1.5rem))] rounded-xl bg-white p-2 text-slate-900">
          <LessonRecorderSlot
            sessionId={call.sessionId}
            role="teacher"
            priority="dock"
          />
        </div>
      )}
      {mode === "mini" && (
        <div className="absolute top-1.5 right-1.5 z-20 flex gap-1">
          <button
            type="button"
            aria-label="畳む"
            onClick={() => setMode("collapsed")}
            className="flex size-8 items-center justify-center rounded-full bg-black/55 hover:bg-black/75"
          >
            <Minus className="size-4" />
          </button>
          <button
            type="button"
            aria-label="全画面"
            onClick={() => setMode("full")}
            className="flex size-8 items-center justify-center rounded-full bg-black/55 hover:bg-black/75"
          >
            <Maximize2 className="size-4" />
          </button>
        </div>
      )}
      {mode === "collapsed" && (
        <button
          type="button"
          onClick={() => setMode("mini")}
          className="flex h-12 items-center gap-2 rounded-full bg-emerald-600 px-4 text-sm font-semibold"
        >
          <Video className="size-4" />
          通話中
        </button>
      )}
      {mode === "mini" && error && (
        <button
          type="button"
          aria-label="閉じる"
          onClick={onClose}
          className="absolute top-1.5 left-1.5 z-20 flex size-8 items-center justify-center rounded-full bg-black/55"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );

  return createPortal(body, document.body);
}
