import { defaultDocumentTitle } from "@/lib/documents/title";
import {
  CUSTOM_DOCUMENT_TYPE,
  documentTypeLabel,
  normalizeCustomName,
  normalizeDocumentQuestion,
} from "@/lib/documents/kind";
import type { Document, DocumentCreateRequest } from "@/lib/types/document";

/**
 * 新しい書類の中身を組む。生徒が作る経路と、授業で白紙から書き直した文から作る経路の
 * 両方がここを通す（種類・大学・学部・独自書類の名前と設問・目標字数・締切をそろえる）。
 */
export function newDocumentData(
  userId: string,
  input: Pick<
    DocumentCreateRequest,
    | "type"
    | "universityId"
    | "facultyId"
    | "universityName"
    | "facultyName"
    | "targetWordCount"
    | "deadline"
    | "initialContent"
    | "customName"
    | "question"
  >,
  now: string
): Omit<Document, "id"> {
  // 独自書類の名前と設問。作りかけで早めに作る経路があるので、空でも作る（下書きの生成で必須にする）
  const customName =
    input.type === CUSTOM_DOCUMENT_TYPE ? normalizeCustomName(input.customName) : "";
  const question = normalizeDocumentQuestion(input.question);
  const content = input.initialContent || "";
  return {
    userId,
    type: input.type,
    universityId: input.universityId,
    facultyId: input.facultyId,
    universityName: input.universityName,
    facultyName: input.facultyName,
    title: defaultDocumentTitle(
      input.universityName ?? "",
      input.facultyName ?? "",
      documentTypeLabel({ type: input.type, customName })
    ),
    content,
    wordCount: content.length,
    // Firestore は undefined を拒むので、無い項目は載せない
    ...(input.targetWordCount !== undefined ? { targetWordCount: input.targetWordCount } : {}),
    ...(input.deadline !== undefined ? { deadline: input.deadline } : {}),
    versions: [],
    status: "draft",
    linkedActivities: [],
    createdAt: now,
    updatedAt: now,
    ...(customName ? { customName } : {}),
    ...(question ? { question } : {}),
  };
}
