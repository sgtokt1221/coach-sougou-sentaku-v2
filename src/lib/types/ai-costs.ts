import type { AiFeatureGroup } from "@/lib/ai/features";

/** 本部の「AIの費用」（GET /api/superadmin/ai-costs） */
export interface AiCostFeatureRow {
  key: string;
  label: string;
  group: AiFeatureGroup;
  count: number;
  jpy: number;
  unpriced: number;
}

export interface AiCostStudentRow {
  uid: string;
  name: string;
  orgName: string;
  count: number;
  jpy: number;
}

export interface AiCostsResponse {
  month: string;
  studentJpy: number;
  systemJpy: number;
  unpriced: number;
  features: AiCostFeatureRow[];
  students: AiCostStudentRow[];
  orgs: { name: string; students: number; jpy: number }[];
}
