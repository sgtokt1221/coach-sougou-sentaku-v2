/**
 * 塾の部屋（ブース・面談室など）。Firestore: rooms/{id}（API の adminDb だけで読み書きする）
 * 授業と毎週の授業は roomId で部屋を指す。オンラインの授業は部屋を持たない。
 */
export interface Room {
  id: string;
  organizationId?: string;
  createdByAdminId: string;
  name: string;
  /** 同じ時間に入れる授業の数（1〜20） */
  capacity: number;
  /** 表の並び順（小さいほど左） */
  order: number;
  createdAt: string;
  updatedAt: string;
}

export const ROOM_CAPACITY_MIN = 1;
export const ROOM_CAPACITY_MAX = 20;
export const ROOM_NAME_MAX = 20;
