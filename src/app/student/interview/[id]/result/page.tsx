"use client";

import { useParams } from "next/navigation";
import { InterviewResultView } from "@/components/interview/InterviewResultView";

export default function InterviewResultPage() {
  const params = useParams();
  return <InterviewResultView id={params?.id as string} />;
}
