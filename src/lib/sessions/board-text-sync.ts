import type { BoardText } from "@/lib/sessions/board";
import { merge3 } from "@/lib/sessions/text-merge";

/**
 * 授業の板の答案を、生徒と講師の画面で同時に直すための同期（画面から切り離した核）。
 *
 * - base: 最後にサーバーと一致していた文と版。サーバーが返した値でだけ進め、版は戻さない。
 * - local: 入力欄の文。
 * - 相手の版が届いたら merge3(base, local, 相手) を入力欄に当てる。
 *   送信中・日本語変換中に届いた版は溜めておき、終わってから当てる（変換中の欄に触らない）。
 * - 保存は版つき。断られたら（409）サーバーの今の文と3方向マージして送り直す。
 */

export type SaveResult =
  | { ok: true; text: BoardText }
  | { ok: false; current: BoardText };

export interface BoardTextSyncDeps {
  /** 保存する。通信の失敗は例外で返す */
  post: (text: string, baseRev: number) => Promise<SaveResult>;
  /** 相手の直しで入力欄の文が変わった */
  onReplace: (text: string, conflict: boolean) => void;
}

export class BoardTextSync {
  private base: { text: string; rev: number };
  private local: string;
  private composing = false;
  private inflight = false;
  private queued: BoardText | null = null;

  constructor(
    initial: BoardText,
    private readonly deps: BoardTextSyncDeps
  ) {
    this.base = { text: initial.text, rev: initial.rev };
    this.local = initial.text;
  }

  get text() {
    return this.local;
  }
  get rev() {
    return this.base.rev;
  }
  get dirty() {
    return this.local !== this.base.text;
  }
  get busy() {
    return this.inflight;
  }
  get isComposing() {
    return this.composing;
  }

  /** 入力欄で打った */
  setLocal(text: string) {
    this.local = text;
  }

  setComposing(composing: boolean) {
    this.composing = composing;
    if (!composing) this.drainQueue();
  }

  /** 購読・読み直しで相手の版が届いた */
  receive(remote: BoardText) {
    if (remote.rev <= this.base.rev) return;
    if (this.composing || this.inflight) {
      if (!this.queued || remote.rev > this.queued.rev) this.queued = remote;
      return;
    }
    this.apply(remote);
  }

  private apply(remote: BoardText) {
    if (remote.rev <= this.base.rev) return;
    const merged = merge3(this.base.text, this.local, remote.text);
    this.base = { text: remote.text, rev: remote.rev };
    if (merged.text !== this.local) {
      this.local = merged.text;
      this.deps.onReplace(merged.text, merged.conflict);
    }
  }

  private drainQueue() {
    if (this.composing || this.inflight || !this.queued) return;
    const q = this.queued;
    this.queued = null;
    this.apply(q);
  }

  /**
   * まだ送っていない直しを送る。すぐ送り直すべき直しが残っていれば true（もう一度呼ぶ）。
   * force は画面を離れるときなど。変換中でも送る。
   */
  async flush(force = false): Promise<boolean> {
    // 送信中・変換中は今は送れない。送り終え・確定のあとに呼び直してもらう
    if (this.inflight || (this.composing && !force)) return false;
    if (!this.dirty) return false;
    this.inflight = true;
    try {
      const res = await this.deps.post(this.local, this.base.rev);
      if (res.ok) {
        // 送ったあとに打った分は local に残る（次の flush で送る）
        if (res.text.rev > this.base.rev) {
          this.base = { text: res.text.text, rev: res.text.rev };
        }
      } else if (this.composing) {
        // 変換中は欄に触らない。確定してから当てる
        if (!this.queued || res.current.rev > this.queued.rev) {
          this.queued = res.current;
        }
      } else if (res.current.rev > this.base.rev) {
        // 相手が先に保存していた。今の文に手元の直しを当て直す
        const merged = merge3(this.base.text, this.local, res.current.text);
        this.base = { text: res.current.text, rev: res.current.rev };
        if (merged.text !== this.local) {
          this.local = merged.text;
          this.deps.onReplace(merged.text, merged.conflict);
        }
      }
    } finally {
      this.inflight = false;
    }
    this.drainQueue();
    // 変換中に断られたら、確定して当て直すまで送り直さない（同じ版で断られ続ける）
    return this.dirty && !this.composing;
  }
}
