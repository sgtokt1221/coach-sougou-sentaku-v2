import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { adminDb } from "@/lib/firebase/admin";
import { aiFeatureInfo } from "@/lib/ai/features";
import type {
  AiCostFeatureRow,
  AiCostStudentRow,
  AiCostsResponse,
} from "@/lib/types/ai-costs";

/**
 * GET /api/superadmin/ai-costs?month=YYYY-MM
 *
 * その月（日本時間）の AI の費用を `aiTraces` から集計する（本部だけ）。
 * 評価スクリプトの分（scope: eval）は数えない。生徒1人あたりは scope: student だけで出す。
 */

function currentMonthJst(): string {
  const d = new Date(Date.now() + 9 * 3600_000);
  return d.toISOString().slice(0, 7);
}

function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

export async function GET(request: NextRequest) {
  const auth = await requireRole(request, ["superadmin"]);
  if (auth instanceof NextResponse) return auth;
  if (!adminDb) return NextResponse.json({ error: "DB 未設定" }, { status: 503 });
  const db = adminDb;

  const q = request.nextUrl.searchParams.get("month");
  const month = q && /^\d{4}-(0[1-9]|1[0-2])$/.test(q) ? q : currentMonthJst();
  const from = new Date(`${month}-01T00:00:00+09:00`);
  const to = new Date(`${nextMonth(month)}-01T00:00:00+09:00`);

  const snap = await db
    .collection("aiTraces")
    .where("createdAt", ">=", from)
    .where("createdAt", "<", to)
    .get();

  const features = new Map<string, AiCostFeatureRow>();
  const byStudent = new Map<string, { count: number; jpy: number }>();
  let studentJpy = 0;
  let systemJpy = 0;
  let unpriced = 0;

  for (const doc of snap.docs) {
    const d = doc.data();
    const uid = typeof d.uid === "string" ? d.uid : null;
    // 2026-12 以前の手書きの記録は scope を持たない
    const scope: string = d.scope ?? (uid ? "student" : "system");
    if (scope === "eval") continue;
    if (d.ok === false) continue;
    const jpy = typeof d.costJpy === "number" ? d.costJpy : null;

    const info = aiFeatureInfo(String(d.feature ?? "unknown"));
    const row = features.get(info.key) ?? {
      key: info.key,
      label: info.label,
      group: info.group,
      count: 0,
      jpy: 0,
      unpriced: 0,
    };
    row.count++;
    if (jpy == null) {
      row.unpriced++;
      unpriced++;
    } else {
      row.jpy += jpy;
    }
    features.set(info.key, row);

    if (scope === "student" && uid) {
      const s = byStudent.get(uid) ?? { count: 0, jpy: 0 };
      s.count++;
      s.jpy += jpy ?? 0;
      byStudent.set(uid, s);
      studentJpy += jpy ?? 0;
    } else {
      systemJpy += jpy ?? 0;
    }
  }

  // 生徒の名前と塾（生徒に塾が無ければ担当の塾）
  const uids = [...byStudent.keys()];
  const users = uids.length
    ? await db.getAll(...uids.map((u) => db.doc(`users/${u}`)))
    : [];
  const userData = new Map(users.map((u) => [u.id, u.data() ?? {}]));
  // 古い記録には講師の uid が付いたものがある（先生へのヒント）。生徒でない人の分は全体の分に回す
  for (const uid of uids) {
    const role = userData.get(uid)?.role;
    if (role && role !== "student") {
      const s = byStudent.get(uid)!;
      studentJpy -= s.jpy;
      systemJpy += s.jpy;
      byStudent.delete(uid);
      userData.delete(uid);
    }
  }
  const managers = [
    ...new Set(
      [...userData.values()]
        .filter((u) => !u.organizationId && typeof u.managedBy === "string")
        .map((u) => u.managedBy as string)
    ),
  ];
  const managerDocs = managers.length
    ? await db.getAll(...managers.map((u) => db.doc(`users/${u}`)))
    : [];
  const managerOrg = new Map(
    managerDocs.map((m) => [m.id, m.data()?.organizationId as string | undefined])
  );
  const orgIdOf = (u: Record<string, unknown>): string | undefined =>
    (u.organizationId as string | undefined) ??
    (typeof u.managedBy === "string" ? managerOrg.get(u.managedBy) : undefined);
  const orgIds = [
    ...new Set([...userData.values()].map(orgIdOf).filter((x): x is string => !!x)),
  ];
  const orgDocs = orgIds.length
    ? await db.getAll(...orgIds.map((o) => db.doc(`organizations/${o}`)))
    : [];
  const orgName = new Map(orgDocs.map((o) => [o.id, String(o.data()?.name ?? "")]));

  const students: AiCostStudentRow[] = [...byStudent.keys()]
    .map((uid) => {
      const u = userData.get(uid) ?? {};
      const oid = orgIdOf(u);
      return {
        uid,
        name: String(u.displayName ?? "（削除済み）"),
        orgName: oid ? orgName.get(oid) || "（名前なし）" : "塾なし",
        ...byStudent.get(uid)!,
      };
    })
    .sort((a, b) => b.jpy - a.jpy);

  const orgMap = new Map<string, { name: string; students: number; jpy: number }>();
  for (const s of students) {
    const o = orgMap.get(s.orgName) ?? { name: s.orgName, students: 0, jpy: 0 };
    o.students++;
    o.jpy += s.jpy;
    orgMap.set(s.orgName, o);
  }

  const res: AiCostsResponse = {
    month,
    studentJpy,
    systemJpy,
    unpriced,
    features: [...features.values()].sort((a, b) => b.jpy - a.jpy),
    students,
    orgs: [...orgMap.values()].sort((a, b) => b.jpy - a.jpy),
  };
  return NextResponse.json(res);
}
