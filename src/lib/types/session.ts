import type { PracticeQuestion } from "@/lib/types/growth-report";

export type SessionStatus =
  | "scheduled"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "ended";
export type SessionType =
  | "coaching"
  | "mock_interview"
  | "essay_review"
  | "general"
  | "group_review";

/** 探究授業中に生徒が入力する資料画像 1 件 (Storage のダウンロードURL参照) */
export interface ResearchInputAttachment {
  url: string;
  mediaType: string;
  name: string;
}

/** 探究授業中の生徒入力 (sessions/{id}.researchInputs)。講師画面へライブ反映する */
export interface ResearchSessionInputs {
  topic?: string;
  sourceUrls?: string[];
  memo?: string;
  attachments?: ResearchInputAttachment[];
  updatedAt?: string;
}

export interface Session {
  id: string;
  teacherId: string;
  studentId: string;
  teacherName: string;
  studentName: string;
  createdByAdminId?: string;
  type: SessionType;
  status: SessionStatus;
  /** 自己探究授業セッション（生徒が教える回）。true のとき生徒側で探究パネルを表示 */
  isResearch?: boolean;
  /** 毎週の授業の登録から作った回の登録ID（recurringClassTemplates） */
  recurringTemplateId?: string | null;
  /** 毎週の授業として作ったときの日（YYYY-MM-DD）。動かしても変えない。作り直しの判定に使う */
  occurrenceDate?: string | null;
  /** 探究セッションに対する講師の所見（自由コメント。生徒にも表示） */
  researchTeacherComment?: string;
  /** 探究授業中に生徒が端末から入力する内容（講師セッションへライブ反映） */
  researchInputs?: ResearchSessionInputs;
  /**
   * 授業形態 (1 対 1 のみ)。online はアプリ内通話、offline は対面。
   * 未設定は対面として扱う。作成APIは必ずどちらかを書く。
   */
  format?: "online" | "offline";
  /** 部屋（rooms）。対面のときだけ。消した部屋の id が残ることがある（表では「部屋なし」） */
  roomId?: string | null;
  scheduledAt: string;
  duration?: number;
  notes?: string;
  summary?: SessionSummary;
  /** 授業前の AI 生成台本 (講師編集可) */
  prepPlan?: LessonPrepPlan;
  /** 授業前に AI 生成した「今日使う類題」(台本とセット生成、講師編集可) */
  practiceQuestions?: PracticeQuestion[];
  /** 授業後の振り返り */
  debrief?: LessonDebrief;
  /** 授業実際開始時刻 (講師が「授業を開始」押下時) */
  startedAt?: string;
  /** 授業実際終了時刻 (「授業を終了」押下時) */
  endedAt?: string;
  /** Firebase Storage の署名付き URL (録音再生用) */
  recordingUrl?: string;
  /** Storage 上の path (再取得・削除用) */
  recordingPath?: string;
  recordingDurationSec?: number;
  recordingSizeBytes?: number;
  /** Whisper 文字起こし結果 (保持して再実行回避) */
  transcription?: LessonTranscription;
  /** Google Calendar event ID (同期更新/削除に使用) */
  calendarEventId?: string;
  /** 予定を入れた人（その人の Google カレンダーにある）。旧データは無く、講師のカレンダーを見る */
  calendarOwnerUid?: string;
  /** Phase 2: 両側録音の進行状態 (両ブラウザで onSnapshot 同期) */
  recordingState?: SessionRecordingState;
  /** Phase 2: 生徒側録音 */
  studentRecordingUrl?: string;
  studentRecordingPath?: string;
  studentRecordingDurationSec?: number;
  studentRecordingSizeBytes?: number;
  /** Phase 2: 生徒側 Whisper 結果 (マージ前に保持) */
  studentTranscription?: LessonTranscription;
  /** 話者分離した授業記録 (講師/生徒を時系列マージした文字起こし) */
  lessonTranscript?: LessonTranscriptRecord;
  sharedWithStudent: boolean;
  /**
   * 生徒に送った報告書の写し。生徒の画面はこれを読む（summary は講師が自動保存で直している途中の版）。
   * 無い回（この仕組みより前に共有した回）は summary を読む。
   */
  sharedSummary?: SessionSummary;
  /** 生徒に届く授業の報告（送ったときの写し。サーバーだけが書く） */
  sharedReport?: import("@/lib/types/session-report").SharedSessionReport;
  /** 生徒に返すときだけ付く。台本の今日のゴール（prepPlan.goal の写し） */
  lessonGoal?: string;
  /** 生徒が「次の授業までにやること」にチェックした時刻（todo の id → ISO） */
  studentTodoChecks?: Record<string, string>;
  /**
   * 欄ごとの版（ISO 文字列）。自動保存はこれを送り、保存先の方が新しければ 409 で断る。
   * 文書全体の updatedAt は録音などほかの書き込みでも進むので、欄ごとに持つ。
   * 欄を書く経路（AI の下書きを含む）は必ず該当する版を進める。
   */
  fieldVersions?: Partial<Record<SessionVersionedField, string>>;
  // Group review fields
  theme?: string;
  targetWeakness?: string;
  submissionDeadline?: string;
  votingEnabled?: boolean;
  participantIds?: string[];
  maxParticipants?: number;
  /** 欠席連絡の記録 (status=cancelled を欠席として運用) */
  absenceReportedBy?: "student" | "admin" | "teacher";
  absenceReportedAt?: string;
  // Standard fields
  createdAt: string;
  updatedAt: string;
}

/** 欄ごとに版を持つ（自動保存する）セッションの欄 */
export type SessionVersionedField =
  | "notes"
  | "summary"
  | "debrief"
  | "prepPlan"
  | "practiceQuestions"
  | "researchTeacherComment";

export interface SessionSummary {
  overview: string;
  topicsDiscussed: string[];
  strengths: string[];
  improvements: string[];
  actionItems: ActionItem[];
  generatedAt: string;
  /**
   * 誰が書いたか。講師が保存した報告書は、文字起こしからの AI 下書きで上書きしない。
   * 無いもの（旧データ）は AI 扱い。
   */
  source?: "ai" | "teacher";
}

export interface ActionItem {
  task: string;
  assignee: "student" | "teacher";
  deadline?: string;
  completed: boolean;
}

/** 授業前の AI 生成台本 (ソクラテス式の問いかけリスト) */
export interface LessonPrepPlan {
  goal: string;
  questions: string[];
  cautions: string[];
  /** 今日のテーマ (短い見出し。AI 生成、講師編集可) */
  theme?: string;
  generatedAt: string;
  generatedBy: "ai" | "teacher" | "ai_then_teacher";
}

/** Phase 2: 両側録音の進行状態 */
export interface SessionRecordingState {
  teacherRecording: boolean;
  teacherStartedAt?: string;
  studentRecording: boolean;
  studentStartedAt?: string;
  /** 講師が「授業を終了」を押した時刻 (生徒側の自動停止トリガー) */
  stopRequestedAt?: string;
}

/** Whisper 文字起こし結果 */
export interface LessonTranscription {
  fullText: string;
  segments: Array<{ start: number; end: number; text: string }>;
  language: string;
  transcribedAt: string;
}

/** 授業後の振り返り (講師入力 + AI 下書き) */
export interface LessonDebrief {
  /** 講師の気づきメモ (自由記述) */
  notes: string;
  /** 授業で新たに発見した弱点の area 名 */
  newWeaknessAreas: string[];
  /** 次回セッションの台本生成に使うシード */
  nextAgendaSeed: string;
  /** AI が文字起こしから抽出した反省点/課題 (次回授業の反省点として表示・台本に反映) */
  reflectionPoints?: string[];
  /**
   * 生徒の弱点DBへ入れた newWeaknessAreas。講師が1件ずつ確定したものだけが入る。
   * 自動保存（打ちかけの文字）と AI の下書きは弱点DBへ入れない。同じ名前は二度数えない。
   */
  syncedWeaknessAreas?: string[];
  /** 最終更新時刻 ISO */
  capturedAt: string;
}

/** 話者分離した授業記録 (録音文字起こし。講師/生徒の別ストリームを時系列マージ) */
export interface LessonTranscriptRecord {
  fullText: string;
  segments: Array<{
    speaker: "teacher" | "student";
    /** 授業開始からの相対秒 (時系列ソート済み) */
    start: number;
    text: string;
  }>;
  transcribedAt: string;
}

export interface SessionCreateRequest {
  teacherId: string;
  studentId: string;
  teacherName: string;
  studentName: string;
  type: SessionType;
  format?: "online" | "offline";
  scheduledAt: string;
  notes?: string;
  /** 自己探究授業セッションとして作成するか */
  isResearch?: boolean;
}

export interface GroupSessionFields {
  participantIds: string[];
  maxParticipants: number;
  theme?: string;
  targetWeakness?: string;
  submissionDeadline: string;
  votingEnabled: boolean;
}

export interface SessionSubmission {
  id: string;
  sessionId: string;
  essayId: string;
  userId: string;
  anonymousLabel: string;
  ocrText: string;
  topic?: string;
  scores?: { total: number };
  /** 合計の満点。口頭試問型は60。旧データは無し（=50） */
  scoreMaximum?: number;
  voteCount: number;
  selectedByTeacher: boolean;
  createdAt: string;
}

export interface SubmissionVote {
  voterId: string;
  submissionId: string;
  createdAt: string;
}

export interface GroupSessionCreateRequest {
  teacherId: string;
  teacherName: string;
  type: "group_review";
  scheduledAt: string;
  notes?: string;
  theme?: string;
  targetWeakness?: string;
  submissionDeadline: string;
  maxParticipants?: number;
  participantIds?: string[];
}

export const SESSION_TYPE_LABELS: Record<SessionType, string> = {
  coaching: "コーチング",
  mock_interview: "模擬面接",
  essay_review: "小論文レビュー",
  general: "面談",
  group_review: "グループ添削",
};

/**
 * 作成フォームで選べる種別。
 * coaching / essay_review は「面談 (general)」に統合済みだが、過去に作成された
 * セッションの表示用に SESSION_TYPE_LABELS のキー自体は残してある（後方互換）。
 */
export const SESSION_TYPE_CREATE_OPTIONS: SessionType[] = [
  "general", // 面談（1対1全般）
  "mock_interview", // 模擬面接（サマリーが面接特化）
  "group_review", // グループ添削（別フロー）
];

/** UI上の種別（type + isResearch を1軸に射影）。データは従来の type/isResearch で保存。 */
export type SessionKind =
  | "general"
  | "mock_interview"
  | "research"
  | "group_review";

/** SessionKind の表示ラベル。 */
export const SESSION_KIND_LABELS: Record<SessionKind, string> = {
  general: "面談",
  mock_interview: "模擬面接",
  research: "探究授業",
  group_review: "グループ添削",
};

/** 各種別の1行補足（違いの明示）。 */
export const SESSION_KIND_DESCRIPTIONS: Record<SessionKind, string> = {
  general: "1対1の全般セッション",
  mock_interview: "面接練習（要約・振り返りが面接特化）",
  research: "生徒が講師に教える回（探究授業）",
  group_review: "グループ添削（別フロー）",
};

/** カレンダー/1対1作成で選べる種別（group_review は別経路）。 */
export const SESSION_KIND_CREATE_OPTIONS: SessionKind[] = [
  "general",
  "mock_interview",
  "research",
];

/**
 * SessionKind → 保存用の { type, isResearch }。
 * research は type=general + isResearch=true に射影（探究は専用レイアウトで扱う）。
 * @param kind UI種別
 * @returns 保存用の type と isResearch
 */
export function kindToTypeResearch(kind: SessionKind): {
  type: SessionType;
  isResearch: boolean;
} {
  if (kind === "research") return { type: "general", isResearch: true };
  return { type: kind as SessionType, isResearch: false };
}

/**
 * 保存済み { type, isResearch } → UI種別。
 * isResearch 優先。レガシー(coaching/essay_review)は面談(general)へ寄せる。
 * @param type 保存済みの SessionType
 * @param isResearch 探究フラグ
 * @returns UI種別
 */
export function typeResearchToKind(
  type: SessionType,
  isResearch?: boolean
): SessionKind {
  if (isResearch) return "research";
  if (type === "mock_interview") return "mock_interview";
  if (type === "group_review") return "group_review";
  return "general";
}

export const SESSION_STATUS_LABELS: Record<SessionStatus, string> = {
  scheduled: "予定",
  in_progress: "実施中",
  completed: "完了",
  cancelled: "欠席",
  ended: "終了",
};

/** duration 未設定セッションの既定所要時間（分）。終了判定に使う。 */
export const SESSION_DEFAULT_DURATION_MIN = 60;

/**
 * scheduledAt を読む。タイムゾーン無し（`2026-09-26T17:00`）は日本時間として読む。
 * そのまま new Date すると、サーバー（UTC）では9時間遅い時刻になる。
 */
export function parseScheduledAt(scheduledAt: string): number {
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(scheduledAt);
  return new Date(hasZone ? scheduledAt : `${scheduledAt}+09:00`).getTime();
}

/** セッションの終了予定時刻(ms)。duration 未設定は既定 60 分で計算。 */
export function sessionEndTime(session: {
  scheduledAt: string;
  duration?: number | null;
}): number {
  const start = parseScheduledAt(session.scheduledAt);
  const mins =
    typeof session.duration === "number" && session.duration > 0
      ? session.duration
      : SESSION_DEFAULT_DURATION_MIN;
  return start + mins * 60_000;
}

/**
 * 予定/実施中のまま終了予定時刻を過ぎていて、「終了(ended)」へ遷移すべきか。
 * completed / cancelled / ended は対象外（手動確定・終了済みは尊重）。
 */
export function shouldMarkEnded(
  session: {
    status: SessionStatus;
    scheduledAt: string;
    duration?: number | null;
  },
  now: number = Date.now()
): boolean {
  if (session.status !== "scheduled" && session.status !== "in_progress")
    return false;
  const start = parseScheduledAt(session.scheduledAt);
  if (Number.isNaN(start)) return false;
  return sessionEndTime(session) <= now;
}
