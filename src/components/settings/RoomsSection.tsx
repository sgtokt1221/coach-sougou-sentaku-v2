"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, DoorOpen } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useAuthSWR } from "@/lib/api/swr";
import { authFetch } from "@/lib/api/client";
import { useAutosave } from "@/hooks/useAutosave";
import type { Room } from "@/lib/types/room";
import { ROOM_CAPACITY_MAX, ROOM_CAPACITY_MIN, ROOM_NAME_MAX } from "@/lib/types/room";

const input = "h-11 rounded-xl border border-input bg-background px-3 text-base";

async function patchRoom(id: string, body: Record<string, unknown>) {
  const res = await authFetch(`/api/admin/rooms?id=${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error ?? "保存できませんでした");
  }
}

/**
 * 設定: 部屋。塾の部屋（ブース・面談室）と定員。授業の予定の表は部屋ごとの列に分かれる。
 * 名前と定員は打ち終わりで自動保存。管理者だけ。
 */
export function RoomsSection() {
  const { userProfile } = useAuth();
  const isAdmin = userProfile?.role === "admin" || userProfile?.role === "superadmin";
  const { data: rooms = [], mutate } = useAuthSWR<Room[]>(isAdmin ? "/api/admin/rooms" : null);
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);

  if (!isAdmin) return null;

  async function add() {
    const name = newName.trim();
    if (!name || adding) return;
    setAdding(true);
    try {
      const res = await authFetch("/api/admin/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, capacity: 1 }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "足せませんでした");
      setNewName("");
      await mutate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "足せませんでした");
    } finally {
      setAdding(false);
    }
  }

  // 上下の入れ替え（2部屋の order を取り替える）
  async function swap(i: number, j: number) {
    const a = rooms[i];
    const b = rooms[j];
    if (!a || !b) return;
    try {
      await Promise.all([patchRoom(a.id, { order: b.order }), patchRoom(b.id, { order: a.order })]);
      await mutate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "並べ替えられませんでした");
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <DoorOpen className="size-4 text-primary" />
          部屋
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {rooms.length > 0 && (
          <div className="text-muted-foreground grid grid-cols-[1fr_6rem_7rem] gap-2 px-1 text-sm font-bold">
            <span>名前</span>
            <span>定員</span>
            <span />
          </div>
        )}
        {rooms.map((r, i) => (
          <RoomRow
            key={r.id}
            room={r}
            first={i === 0}
            last={i === rooms.length - 1}
            onUp={() => void swap(i, i - 1)}
            onDown={() => void swap(i, i + 1)}
            onChanged={() => void mutate()}
          />
        ))}
        <div className="flex gap-2">
          <input
            aria-label="新しい部屋の名前"
            className={`${input} min-w-0 flex-1`}
            value={newName}
            maxLength={ROOM_NAME_MAX}
            placeholder="ブース1"
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) void add();
            }}
          />
          <Button className="h-11 rounded-xl px-5" disabled={!newName.trim() || adding} onClick={() => void add()}>
            足す
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function RoomRow({
  room,
  first,
  last,
  onUp,
  onDown,
  onChanged,
}: {
  room: Room;
  first: boolean;
  last: boolean;
  onUp: () => void;
  onDown: () => void;
  onChanged: () => void;
}) {
  const [value, setValue] = useState({ name: room.name, capacity: room.capacity });
  const [confirmDelete, setConfirmDelete] = useState(false);

  useAutosave(
    value,
    async (v) => {
      try {
        await patchRoom(room.id, { name: v.name.trim(), capacity: v.capacity });
        onChanged();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "保存できませんでした");
        throw e;
      }
    },
    {
      delay: 700,
      isValid: (v) =>
        !!v.name.trim() &&
        Number.isInteger(v.capacity) &&
        v.capacity >= ROOM_CAPACITY_MIN &&
        v.capacity <= ROOM_CAPACITY_MAX,
      saveKey: (v) => `${v.name.trim()}|${v.capacity}`,
    }
  );

  async function remove() {
    try {
      const res = await authFetch(`/api/admin/rooms?id=${room.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      onChanged();
    } catch {
      toast.error("消せませんでした");
    }
  }

  return (
    <div className="grid grid-cols-[1fr_6rem_7rem] items-center gap-2" data-room-id={room.id}>
      <input
        aria-label={`${room.name}の名前`}
        className={`${input} min-w-0`}
        value={value.name}
        maxLength={ROOM_NAME_MAX}
        onChange={(e) => setValue((v) => ({ ...v, name: e.target.value }))}
      />
      <select
        aria-label={`${room.name}の定員`}
        className={input}
        value={value.capacity}
        onChange={(e) => setValue((v) => ({ ...v, capacity: Number(e.target.value) }))}
      >
        {Array.from({ length: ROOM_CAPACITY_MAX }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>
            {n}人
          </option>
        ))}
      </select>
      {confirmDelete ? (
        <div className="flex gap-1">
          <Button variant="destructive" size="sm" className="h-11 flex-1 rounded-xl px-2" onClick={() => void remove()}>
            消す
          </Button>
          <Button variant="ghost" size="sm" className="h-11 rounded-xl px-1" onClick={() => setConfirmDelete(false)}>
            やめる
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon" className="size-9" aria-label="上へ" disabled={first} onClick={onUp}>
            <ArrowUp className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" className="size-9" aria-label="下へ" disabled={last} onClick={onDown}>
            <ArrowDown className="size-4" />
          </Button>
          <button
            type="button"
            className="whitespace-nowrap px-1.5 text-sm font-medium text-[#b42318] hover:underline"
            onClick={() => setConfirmDelete(true)}
          >
            消す
          </button>
        </div>
      )}
    </div>
  );
}
