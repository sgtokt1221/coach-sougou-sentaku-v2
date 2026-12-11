import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { adminDb } from "@/lib/firebase/admin";
import { ROOM_CAPACITY_MAX, ROOM_CAPACITY_MIN, ROOM_NAME_MAX } from "@/lib/types/room";
import { callerOrgId, ownsRoom } from "@/lib/sessions/rooms";

/** 名前と定員の検査（変えた項目だけ） */
function parseRoomFields(
  b: Record<string, unknown>,
): { ok: true; fields: Record<string, unknown> } | { ok: false; error: string } {
  const fields: Record<string, unknown> = {};
  if (b.name !== undefined) {
    const name = typeof b.name === "string" ? b.name.trim() : "";
    if (!name || name.length > ROOM_NAME_MAX) return { ok: false, error: `名前は1〜${ROOM_NAME_MAX}字です` };
    fields.name = name;
  }
  if (b.capacity !== undefined) {
    const c = b.capacity;
    if (!Number.isInteger(c) || (c as number) < ROOM_CAPACITY_MIN || (c as number) > ROOM_CAPACITY_MAX) {
      return { ok: false, error: `定員は${ROOM_CAPACITY_MIN}〜${ROOM_CAPACITY_MAX}人です` };
    }
    fields.capacity = c;
  }
  if (b.order !== undefined) {
    if (!Number.isInteger(b.order)) return { ok: false, error: "並び順が不正です" };
    fields.order = b.order;
  }
  return { ok: true, fields };
}

/** GET: 自分の塾の部屋（並び順） */
export async function GET(request: NextRequest) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  if (!adminDb) return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });

  const orgId = await callerOrgId(adminDb, auth.uid);
  const snap = orgId
    ? await adminDb.collection("rooms").where("organizationId", "==", orgId).get()
    : await adminDb.collection("rooms").where("createdByAdminId", "==", auth.uid).get();
  const rooms = snap.docs
    .map((d) => ({ ...d.data(), id: d.id }) as { id: string; order?: number; createdAt?: string })
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.createdAt).localeCompare(String(b.createdAt)));
  return NextResponse.json(rooms);
}

/** POST `{ name, capacity }`: 部屋を足す（管理者だけ） */
export async function POST(request: NextRequest) {
  const auth = await requireRole(request, ["admin", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  if (!adminDb) return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });

  const b = await request.json().catch(() => null);
  if (!b || typeof b !== "object" || b.name === undefined) {
    return NextResponse.json({ error: "名前を入れてください" }, { status: 400 });
  }
  const v = parseRoomFields({ capacity: 1, ...b, order: undefined });
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });

  const orgId = await callerOrgId(adminDb, auth.uid);
  const existing = orgId
    ? await adminDb.collection("rooms").where("organizationId", "==", orgId).get()
    : await adminDb.collection("rooms").where("createdByAdminId", "==", auth.uid).get();
  const order = Math.max(0, ...existing.docs.map((d) => Number(d.data().order) || 0)) + 1;
  const now = new Date().toISOString();
  const ref = adminDb.collection("rooms").doc();
  const doc = {
    ...v.fields,
    id: ref.id,
    organizationId: orgId ?? undefined,
    createdByAdminId: auth.uid,
    order,
    createdAt: now,
    updatedAt: now,
  };
  await ref.set(doc);
  return NextResponse.json(doc, { status: 201 });
}

/** PATCH `?id=` `{ name?, capacity?, order? }`: 自分の塾の部屋を直す（管理者だけ） */
export async function PATCH(request: NextRequest) {
  const auth = await requireRole(request, ["admin", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  if (!adminDb) return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id が必要です" }, { status: 400 });
  const ref = adminDb.doc(`rooms/${id}`);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ error: "見つかりません" }, { status: 404 });
  if (!ownsRoom(snap.data()!, auth.uid, await callerOrgId(adminDb, auth.uid))) {
    return NextResponse.json({ error: "権限がありません" }, { status: 403 });
  }
  const b = await request.json().catch(() => null);
  if (!b || typeof b !== "object") return NextResponse.json({ error: "不正なリクエスト" }, { status: 400 });
  const v = parseRoomFields(b);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  await ref.update({ ...v.fields, updatedAt: new Date().toISOString() });
  const after = await ref.get();
  return NextResponse.json({ ...after.data(), id: after.id });
}

/** DELETE `?id=`: 自分の塾の部屋を消す（管理者だけ）。授業の roomId は残り、表では「部屋なし」に出る */
export async function DELETE(request: NextRequest) {
  const auth = await requireRole(request, ["admin", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  if (!adminDb) return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id が必要です" }, { status: 400 });
  const ref = adminDb.doc(`rooms/${id}`);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ error: "見つかりません" }, { status: 404 });
  if (!ownsRoom(snap.data()!, auth.uid, await callerOrgId(adminDb, auth.uid))) {
    return NextResponse.json({ error: "権限がありません" }, { status: 403 });
  }
  await ref.delete();
  return NextResponse.json({ ok: true });
}
