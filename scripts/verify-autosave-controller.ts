/**
 * 自動保存の部品（src/lib/autosave/controller.ts）の約束を確かめる。
 *   npx tsx scripts/verify-autosave-controller.ts
 * 直列化・変化なしの省略・衝突で止まる・失敗の自動再試行・isValid と、
 * サーバー側の版の比較（src/lib/api/version-guard.ts）を見る。
 */
import {
  AutosaveConflictError,
  AutosaveController,
  type AutosaveStatus,
} from "../src/lib/autosave/controller";
import { staleVersion } from "../src/lib/api/version-guard";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) console.log(`ok   ${name}`);
  else {
    failed++;
    console.error(`FAIL ${name} ${detail}`);
  }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(initial: string, opts?: { isValid?: (v: string) => boolean }) {
  let value = initial;
  const saved: string[] = [];
  const statuses: AutosaveStatus[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let behavior: "ok" | "fail" | "conflict" = "ok";
  const c = new AutosaveController<string>(initial, {
    getValue: () => value,
    save: async (v) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await wait(20);
      inFlight--;
      if (behavior === "fail") throw new Error("network");
      if (behavior === "conflict") throw new AutosaveConflictError();
      saved.push(v);
    },
    isValid: opts?.isValid,
    onStatus: (s) => statuses.push(s),
    retryDelay: 30,
  });
  return {
    c,
    saved,
    statuses,
    set: (v: string) => {
      value = v;
      c.noteChange(v);
    },
    behave: (b: typeof behavior) => (behavior = b),
    maxInFlight: () => maxInFlight,
  };
}

async function main() {
  {
    const t = setup("a");
    await t.c.run();
    check("変化が無ければ保存しない", t.saved.length === 0);
  }
  {
    const t = setup("a");
    t.set("b");
    const p1 = t.c.run();
    t.set("c");
    const p2 = t.c.run();
    t.set("d");
    const p3 = t.c.run();
    await Promise.all([p1, p2, p3]);
    check("保存は一度に1本だけ", t.maxInFlight() === 1);
    check(
      "保存中の要求は1件にまとめて最新の値で走る",
      t.saved.join(",") === "b,d",
      t.saved.join(",")
    );
    check("最後は saved", t.statuses.at(-1) === "saved");
  }
  {
    const t = setup("a");
    t.set("b");
    t.behave("conflict");
    await t.c.run();
    check("衝突で conflict になる", t.statuses.at(-1) === "conflict");
    t.behave("ok");
    t.set("c");
    await t.c.run();
    check("衝突のあとは保存しない", t.saved.length === 0);
    t.c.setBaseline("server");
    t.set("server2");
    await t.c.run();
    check(
      "読み直した値を取り込むと再び保存する",
      t.saved.join(",") === "server2",
      t.saved.join(",")
    );
  }
  {
    const t = setup("a");
    t.set("b");
    t.behave("fail");
    await t.c.run();
    check("失敗で error になる", t.statuses.at(-1) === "error");
    t.behave("ok");
    await wait(80);
    check("失敗のあと1回だけ自動で再試行する", t.saved.join(",") === "b");
  }
  {
    const t = setup("a");
    t.set("b");
    t.behave("fail");
    await t.c.run();
    await wait(80);
    const before = t.statuses.filter((s) => s === "saving").length;
    await wait(80);
    const after = t.statuses.filter((s) => s === "saving").length;
    check(
      "自動の再試行は1回だけ",
      before === 2 && after === 2,
      `${before},${after}`
    );
    t.behave("ok");
    await t.c.retry();
    check("retry で保存できる", t.saved.join(",") === "b");
  }
  {
    const t = setup("x", { isValid: (v) => v.trim() !== "" });
    t.set("  ");
    await t.c.run();
    check("不正な値は保存しない", t.saved.length === 0);
    check("不正な値は invalid", t.statuses.at(-1) === "invalid");
    t.set("ok");
    await t.c.run();
    check("直れば保存する", t.saved.join(",") === "ok");
  }
  {
    let value = "本文";
    const saved: string[] = [];
    const c = new AutosaveController<string>(value, {
      getValue: () => value,
      save: async (v) => {
        saved.push(v);
      },
      key: (v) => v.trim(),
      onStatus: () => {},
    });
    value = "本文\n";
    await c.run();
    check("key が同じなら（空白だけの違い）保存しない", saved.length === 0);
    value = "本文2";
    await c.run();
    check("key が変われば保存する", saved.join(",") === "本文2");
  }
  {
    const t = setup("a");
    check("isDirty 変化なし", !t.c.isDirty("a"));
    check("isDirty 変化あり", t.c.isDirty("b"));
  }

  {
    const ts = { toMillis: () => Date.parse("2026-12-11T10:00:00.000Z") };
    check("baseUpdatedAt が無ければ通す", staleVersion({}, ts) === null);
    check(
      "同じ版なら通す（Timestamp）",
      staleVersion({ baseUpdatedAt: "2026-12-11T10:00:00.000Z" }, ts) === null
    );
    check(
      "保存先が新しければ断る（ISO 文字列）",
      staleVersion(
        { baseUpdatedAt: "2026-12-11T10:00:00.000Z" },
        "2026-12-11T10:00:01.000Z"
      ) === "2026-12-11T10:00:01.000Z"
    );
    check(
      "版が分からなければ既存の文書には書かせない",
      staleVersion({ baseUpdatedAt: null }, "2026-12-11T10:00:00.000Z") !== null
    );
    check(
      "保存先に版が無ければ通す",
      staleVersion({ baseUpdatedAt: null }, undefined) === null
    );
  }

  if (failed) {
    console.error(`\n${failed} 件失敗`);
    process.exit(1);
  }
  console.log("\nすべて通過");
}

void main();
