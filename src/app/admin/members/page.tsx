"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import {
  KeyRound,
  Loader2,
  MoreHorizontal,
  Pencil,
  Trash2,
  UserPlus,
} from "lucide-react";
import { authFetch } from "@/lib/api/client";
import { useAuthSWR } from "@/lib/api/swr";
import { resetPassword } from "@/lib/firebase/auth";
import { useAuth } from "@/contexts/AuthContext";
import type { MemberListItem } from "@/lib/types/admin";

interface MembersResponse {
  organizationId: string | null;
  organizationName: string | null;
  ownerAdminUid: string;
  members: MemberListItem[];
}

const MEMBERS_URL = "/api/admin/members";

export default function AdminMembersPage() {
  const { user, userProfile } = useAuth();
  const myUid = user?.uid;
  const { data, isLoading, mutate } = useAuthSWR<MembersResponse>(MEMBERS_URL);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<MemberListItem | null>(null);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const members = data?.members ?? [];
  const iAmOwner =
    userProfile?.role === "superadmin" ||
    (!!myUid && data?.ownerAdminUid === myUid);

  async function handleReset(m: MemberListItem) {
    if (!m.email) {
      toast.error("メールアドレスが登録されていません");
      return;
    }
    if (
      !confirm(
        `${m.displayName || m.email} 宛にパスワード再設定のメールを送りますか？`
      )
    )
      return;
    setBusyUid(m.uid);
    try {
      await resetPassword(m.email);
      toast.success("パスワード再設定のメールを送りました");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "送れませんでした");
    } finally {
      setBusyUid(null);
    }
  }

  async function handleRemove(m: MemberListItem) {
    if (
      !confirm(
        `「${m.displayName}」をこの塾の管理者から外しますか？（アカウント自体は残ります）`
      )
    ) {
      return;
    }
    setBusyUid(m.uid);
    try {
      const res = await authFetch(MEMBERS_URL, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminUid: m.uid }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "外せませんでした");
      }
      toast.success("塾の管理者から外しました");
      await mutate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "外せませんでした");
    } finally {
      setBusyUid(null);
    }
  }

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-bold">
          管理者管理
          {data?.organizationName && (
            <span className="text-muted-foreground ml-2 text-base font-medium">
              {data.organizationName}
            </span>
          )}
        </h1>
        <Button className="h-10 gap-2" onClick={() => setAdding(true)}>
          <UserPlus className="size-4" />
          管理者を追加
        </Button>
      </div>

      <Card>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : members.length === 0 ? (
            <p className="text-muted-foreground text-sm">メンバーがいません</p>
          ) : (
            <ul className="divide-y">
              {members.map((m) => {
                const isMe = m.uid === myUid;
                const canEdit = isMe || iAmOwner;
                const canRemove = !m.isOwner && !isMe;
                return (
                  <li key={m.uid} className="flex items-center gap-3 py-3">
                    <Avatar className="size-10 shrink-0">
                      <AvatarImage
                        src={m.photoURL || undefined}
                        alt={m.displayName}
                      />
                      <AvatarFallback>
                        {m.displayName?.charAt(0)?.toUpperCase() ||
                          m.email?.charAt(0)?.toUpperCase() ||
                          "?"}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">
                          {m.displayName || "（名前未設定）"}
                        </span>
                        {m.isOwner && <Badge variant="secondary">代表</Badge>}
                        {isMe && <Badge variant="outline">あなた</Badge>}
                      </div>
                      <p className="text-muted-foreground truncate text-sm">
                        {m.email}
                      </p>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-10"
                            aria-label={`${m.displayName || m.email} の設定`}
                            disabled={busyUid === m.uid}
                          />
                        }
                      >
                        {busyUid === m.uid ? (
                          <Loader2 className="size-5 animate-spin" />
                        ) : (
                          <MoreHorizontal className="size-5" />
                        )}
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-72">
                        {canEdit && (
                          <DropdownMenuItem onClick={() => setEditing(m)}>
                            <Pencil className="size-4" />
                            名前・メールを変える
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={() => void handleReset(m)}>
                          <KeyRound className="size-4" />
                          パスワード再設定のメールを送る
                        </DropdownMenuItem>
                        {canRemove && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="text-rose-600"
                              onClick={() => void handleRemove(m)}
                            >
                              <Trash2 className="size-4" />
                              塾から外す
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <AddMemberDialog
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={() => void mutate()}
      />
      {editing && (
        <EditMemberDialog
          member={editing}
          onClose={() => setEditing(null)}
          onSaved={() => void mutate()}
        />
      )}
    </div>
  );
}

const ADD_DRAFT_KEY = "admin-members-add-draft";

/** 管理者を追加する窓。書きかけの名前とメールは端末に残す（パスワードは残さない） */
function AddMemberDialog({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [form, setForm] = useState(() => {
    if (typeof window === "undefined") return { email: "", displayName: "" };
    try {
      return {
        email: "",
        displayName: "",
        ...JSON.parse(localStorage.getItem(ADD_DRAFT_KEY) ?? "{}"),
      };
    } catch {
      return { email: "", displayName: "" };
    }
  });
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    localStorage.setItem(ADD_DRAFT_KEY, JSON.stringify(form));
  }, [form]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const email = form.email.trim();
    const displayName = form.displayName.trim();
    if (!email || !displayName || !password) {
      toast.error("全ての項目を入力してください");
      return;
    }
    if (password.length < 6) {
      toast.error("パスワードは6文字以上で入力してください");
      return;
    }
    setCreating(true);
    try {
      const res = await authFetch(MEMBERS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, displayName, password }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "追加できませんでした");
      }
      toast.success("管理者を追加しました");
      setForm({ email: "", displayName: "" });
      setPassword("");
      localStorage.removeItem(ADD_DRAFT_KEY);
      onAdded();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "追加できませんでした");
    } finally {
      setCreating(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>管理者を追加</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleCreate} className="space-y-4" autoComplete="off">
          <div className="space-y-1.5">
            <Label htmlFor="new-admin-name">名前</Label>
            <Input
              id="new-admin-name"
              value={form.displayName}
              onChange={(e) =>
                setForm((f: typeof form) => ({
                  ...f,
                  displayName: e.target.value,
                }))
              }
              autoComplete="off"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-admin-email">メールアドレス</Label>
            <Input
              id="new-admin-email"
              type="email"
              value={form.email}
              onChange={(e) =>
                setForm((f: typeof form) => ({ ...f, email: e.target.value }))
              }
              autoComplete="off"
              required
              placeholder="staff@example.com"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-admin-password">初期パスワード</Label>
            <Input
              id="new-admin-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              required
              minLength={6}
              placeholder="6文字以上"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              閉じる
            </Button>
            <Button type="submit" disabled={creating} className="gap-2">
              {creating && <Loader2 className="size-4 animate-spin" />}
              追加
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 名前・メールを変える窓。打ち終わり（欄を離れたとき）に保存する */
function EditMemberDialog({
  member,
  onClose,
  onSaved,
}: {
  member: MemberListItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [displayName, setDisplayName] = useState(member.displayName);
  const [email, setEmail] = useState(member.email);
  const [saved, setSaved] = useState({
    displayName: member.displayName,
    email: member.email,
  });
  const [saving, setSaving] = useState<null | "displayName" | "email">(null);

  async function save(field: "displayName" | "email", raw: string) {
    const value = raw.trim();
    if (!value || value === saved[field]) return;
    setSaving(field);
    try {
      const res = await authFetch(MEMBERS_URL, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminUid: member.uid, [field]: value }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "変えられませんでした");
      }
      setSaved((s) => ({ ...s, [field]: value }));
      toast.success(
        field === "email" ? "メールアドレスを変えました" : "名前を変えました"
      );
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "変えられませんでした");
    } finally {
      setSaving(null);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>名前・メールを変える</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label
              htmlFor="edit-admin-name"
              className="flex items-center gap-2"
            >
              名前
              {saving === "displayName" && (
                <Loader2 className="size-3.5 animate-spin" />
              )}
            </Label>
            <Input
              id="edit-admin-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              onBlur={() => void save("displayName", displayName)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  void save("displayName", displayName);
                }
              }}
              autoComplete="off"
              maxLength={50}
            />
          </div>
          <div className="space-y-1.5">
            <Label
              htmlFor="edit-admin-email"
              className="flex items-center gap-2"
            >
              メールアドレス
              {saving === "email" && (
                <Loader2 className="size-3.5 animate-spin" />
              )}
            </Label>
            <Input
              id="edit-admin-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => void save("email", email)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  void save("email", email);
                }
              }}
              autoComplete="off"
            />
          </div>
          <div className="flex justify-end">
            <Button variant="outline" onClick={onClose}>
              閉じる
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
