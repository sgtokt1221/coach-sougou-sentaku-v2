/**
 * 自動保存の「いつ・何回保存するか」だけを持つ部品（React に依存しない）。
 *
 * useAutosave がデバウンスと画面のライフサイクルを受け持ち、ここは次を守る。
 * - 保存は一度に1本だけ。保存中に来た要求は1件にまとめ、終わったら最新の値で1回だけ走らせる
 *   （2本同時に飛ぶと、版を送る保存が自分で自分を 409 にする）。
 * - 直近に保存した値と同じなら保存しない。
 * - 版の衝突（AutosaveConflictError）が出たら、それ以後は保存しない。黙って上書きしないため。
 *   読み直した値を setBaseline で取り込むまで止まったままにする。
 * - それ以外の失敗は少し待って1回だけ自動で再試行する。以後は retry か次の入力で。
 * - isValid が false の値（必須の欄が空など）は保存しない。
 */

export type AutosaveStatus =
  | "idle"
  | "saving"
  | "saved"
  | "error"
  | "conflict"
  | "invalid";

/** 保存先の方が新しい版だったときに saveFn が投げる。 */
export class AutosaveConflictError extends Error {
  constructor(message = "別の画面でより新しい内容が保存されています") {
    super(message);
    this.name = "AutosaveConflictError";
  }
}

export interface AutosaveControllerDeps<T> {
  save: (value: T) => Promise<void>;
  getValue: () => T;
  isValid?: (value: T) => boolean;
  onStatus: (status: AutosaveStatus, savedAt?: Date) => void;
  /** 未保存の変更があるかが変わりうるときに呼ばれる */
  onDirty?: (dirty: boolean) => void;
  /**
   * 保存上の中身。これが同じなら変更とみなさない（空白・空行だけの違いで保存しないなど）。
   * 省略時は値そのもの。
   */
  key?: (value: T) => unknown;
  /** 失敗のあと自動で1回だけ再試行するまでの時間(ms) */
  retryDelay?: number;
}

export function serializeAutosaveValue(value: unknown): string {
  return JSON.stringify(value) ?? "";
}

export class AutosaveController<T> {
  private baseline: string;
  private inFlight: Promise<void> | null = null;
  private queued = false;
  private conflict = false;
  private retried = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    initial: T,
    private deps: AutosaveControllerDeps<T>
  ) {
    this.baseline = this.serialize(initial);
  }

  private serialize(value: T): string {
    return serializeAutosaveValue(this.deps.key ? this.deps.key(value) : value);
  }

  setDeps(deps: AutosaveControllerDeps<T>) {
    this.deps = deps;
  }

  /** この値を「保存済み」として扱う（読み込み直後・AIが書いた値の取り込み・衝突の解消）。 */
  setBaseline(value: T) {
    this.baseline = this.serialize(value);
    this.conflict = false;
    this.retried = false;
    this.clearRetry();
    this.deps.onStatus("idle");
    this.deps.onDirty?.(false);
  }

  isDirty(value: T): boolean {
    return this.serialize(value) !== this.baseline;
  }

  get hasConflict(): boolean {
    return this.conflict;
  }

  /** 入力が変わったときに呼ぶ。失敗後の自動再試行の回数を戻す。変更があれば true。 */
  noteChange(value: T): boolean {
    this.retried = false;
    const dirty = this.isDirty(value);
    this.deps.onDirty?.(dirty);
    return dirty;
  }

  /** 保存する。保存中なら終わったあとに最新の値でもう1回だけ走らせ、その完了まで待つ。 */
  run(): Promise<void> {
    if (this.inFlight) {
      this.queued = true;
      return this.inFlight;
    }
    const loop = (async () => {
      do {
        this.queued = false;
        await this.saveOnce();
      } while (this.queued && !this.conflict);
    })();
    this.inFlight = loop;
    return loop.finally(() => {
      this.inFlight = null;
    });
  }

  /** 衝突以外で止まっているときに、手で再試行する。 */
  retry(): Promise<void> {
    this.retried = false;
    this.clearRetry();
    return this.run();
  }

  private clearRetry() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private async saveOnce() {
    if (this.conflict) return;
    const value = this.deps.getValue();
    const snapshot = this.serialize(value);
    if (snapshot === this.baseline) return;
    if (this.deps.isValid && !this.deps.isValid(value)) {
      this.deps.onStatus("invalid");
      return;
    }
    this.clearRetry();
    this.deps.onStatus("saving");
    try {
      await this.deps.save(value);
      this.baseline = snapshot;
      this.retried = false;
      this.deps.onStatus("saved", new Date());
      this.deps.onDirty?.(this.isDirty(this.deps.getValue()));
    } catch (e) {
      if (e instanceof AutosaveConflictError) {
        this.conflict = true;
        this.deps.onStatus("conflict");
        return;
      }
      this.deps.onStatus("error");
      if (!this.retried) {
        this.retried = true;
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          void this.run();
        }, this.deps.retryDelay ?? 4000);
      }
    }
  }
}
