/**
 * 授業の板の同時編集（text-merge / board-text-sync）の検査。
 * 偽のサーバーと2つの画面に乱数の編集・遅延・順序の入れ違い・変換中を流し、
 *   - 最後に両方の画面とサーバーが同じ文になる
 *   - 書き足しだけのときは、どちらが打った文字も消えない
 *   - 画面の版が戻らない
 * を確かめる。 npx tsx scripts/verify-board-sync.ts
 */
import assert from "node:assert/strict";
import { mapCaret, merge3 } from "../src/lib/sessions/text-merge";
import {
  BoardTextSync,
  type SaveResult,
} from "../src/lib/sessions/board-text-sync";
import type { BoardText } from "../src/lib/sessions/board";

// ---- merge3 の決まった例 ----
assert.equal(merge3("abc", "abc", "abXc").text, "abXc");
assert.equal(merge3("abc", "Yabc", "abc").text, "Yabc");
assert.equal(
  merge3("abcdef", "Xabcdef", "abcdefY").text,
  "XabcdefY",
  "離れた直しは両方残る"
);
assert.equal(merge3("abcdef", "aXbcdef", "abcdeYf").text, "aXbcdeYf");
const c = merge3("私は犬が好き", "私は猫が好き", "私は鳥が好き");
assert.ok(
  c.conflict && c.text.includes("猫") && c.text.includes("鳥"),
  "同じ所の直しは両方の文を残す"
);
assert.equal(
  merge3("abc", "aXbc", "aXbc").conflict,
  false,
  "同じ直しは衝突にしない"
);
assert.equal(merge3("abc", "aXbc", "aXbc").text, "aXbc");
// 離れた2か所の手元の直しの間にある相手の直しを落とさない
assert.equal(
  merge3("0123456789", "A0123456789B", "01234X56789").text,
  "A01234X56789B"
);
// カーソル
assert.equal(mapCaret("abcdef", "XXabcdef", 3), 5, "前に足されたらずれる");
assert.equal(mapCaret("abcdef", "abcdefXX", 3), 3, "後ろが直されても動かない");
assert.equal(mapCaret("abcdef", "adef", 4), 2, "前が消されたら詰める");
assert.equal(
  mapCaret("abc", "abXc", 2),
  2,
  "カーソルちょうどへの書き足しは後ろ"
);

// ---- 乱数のシミュレーション ----
let seed = 12345;
const rnd = () =>
  (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = (n: number) => Math.floor(rnd() * n);

class FakeServer {
  state: BoardText = { text: "", rev: 0, updatedAt: "" };
  listeners: ((t: BoardText) => void)[] = [];
  save(text: string, baseRev: number): SaveResult {
    if (baseRev !== this.state.rev)
      return { ok: false, current: { ...this.state } };
    this.state = { text, rev: this.state.rev + 1, updatedAt: "" };
    return { ok: true, text: { ...this.state } };
  }
}

type Task = { at: number; run: () => void };

function simulate(round: number, insertOnly: boolean) {
  const server = new FakeServer();
  const queue: Task[] = [];
  let now = 0;
  const later = (delay: number, run: () => void) =>
    queue.push({ at: now + delay, run });
  const typed: string[] = [];
  let token = 0;

  const makeClient = (name: string) => {
    const box = { text: "" };
    let lastRev = 0;
    let busy = false;
    const sync = new BoardTextSync(
      { text: "", rev: 0, updatedAt: "" },
      {
        // 往復に遅れを入れる。応答の順番は入れ違うことがある
        post: (text, baseRev) =>
          new Promise((resolve) => {
            later(pick(5), () => {
              const res = server.save(text, baseRev);
              if (res.ok) {
                const snap = { ...res.text };
                // 購読の通知も遅れて、順番が入れ違って届く
                for (const cl of clients)
                  later(pick(8), () => cl.receive(snap));
              }
              later(pick(5), () => resolve(res));
            });
          }),
        onReplace: (t) => {
          box.text = t;
        },
      }
    );
    const client = {
      name,
      box,
      sync,
      composing: false,
      receive(t: BoardText) {
        sync.receive(t);
        assert.ok(sync.rev >= lastRev, "版が戻った");
        lastRev = sync.rev;
      },
      async flush(force = false) {
        if (busy) return;
        busy = true;
        try {
          while (await sync.flush(force)) {
            if (sync.busy) break;
          }
        } finally {
          busy = false;
          assert.ok(sync.rev >= lastRev, "版が戻った");
          lastRev = sync.rev;
        }
      },
      edit() {
        const t = box.text;
        const p = pick(t.length + 1);
        if (insertOnly || t.length === 0 || rnd() < 0.7) {
          const tok = Array.from({ length: 1 + pick(3) }, () =>
            String.fromCharCode(0x4e00 + token++)
          ).join("");
          typed.push(tok);
          box.text = t.slice(0, p) + tok + t.slice(p);
        } else {
          const q = Math.min(t.length, p + 1 + pick(5));
          box.text = t.slice(0, p) + t.slice(q);
        }
        sync.setLocal(box.text);
      },
    };
    return client;
  };
  const clients = [makeClient("A"), makeClient("B")];

  // 編集・保存・変換中の切り替えを混ぜる
  for (let step = 0; step < 300; step++) {
    later(step * 2, () => {
      const cl = clients[pick(2)];
      const r = rnd();
      if (r < 0.1) {
        cl.composing = !cl.composing;
        cl.sync.setComposing(cl.composing);
      } else if (r < 0.6 && !cl.composing) {
        cl.edit();
      } else {
        void cl.flush();
      }
    });
  }

  const run = async () => {
    for (let guard = 0; guard < 100000; guard++) {
      queue.sort((a, b) => a.at - b.at);
      const t = queue.shift();
      if (!t) {
        // 静かになった: 変換を終え、残りを送り切る
        let pending = false;
        for (const cl of clients) {
          if (cl.composing) {
            cl.composing = false;
            cl.sync.setComposing(false);
          }
          if (cl.sync.dirty || cl.sync.rev < server.state.rev) pending = true;
        }
        if (!pending) return;
        for (const cl of clients) {
          cl.receive({ ...server.state });
          void cl.flush(true);
        }
        await new Promise((r) => setImmediate(r));
        if (queue.length === 0) {
          for (const cl of clients) cl.receive({ ...server.state });
          if (
            clients.every(
              (cl) => !cl.sync.dirty && cl.sync.rev === server.state.rev
            )
          )
            return;
        }
        continue;
      }
      now = t.at;
      t.run();
      await new Promise((r) => setImmediate(r));
    }
    throw new Error("終わらない");
  };

  return run().then(() => {
    for (const cl of clients) {
      assert.equal(
        cl.box.text,
        server.state.text,
        `round ${round}: ${cl.name} が収束しない`
      );
      assert.equal(cl.sync.text, server.state.text);
    }
    if (insertOnly) {
      for (const tok of typed) {
        for (const ch of tok)
          assert.ok(
            server.state.text.includes(ch),
            `round ${round}: ${ch} が消えた`
          );
      }
    }
  });
}

(async () => {
  for (let i = 0; i < 40; i++) await simulate(i, true);
  for (let i = 0; i < 40; i++) await simulate(100 + i, false);
  console.log("verify-board-sync: ok");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
