"use client";

import { useParams } from "next/navigation";
import { EssayResultView } from "@/components/essay/result/EssayResultView";

export default function EssayResultPage() {
  const params = useParams();
  return <EssayResultView id={params?.id as string} />;
}
