/**
 * Firebase エミュレータに、UI 検証用の最小データを投入する。
 *
 *   npm run emu        # 別ターミナルでエミュレータを起動
 *   npm run seed:emu
 *   npm run dev:emu    # http://localhost:3000/login から下記アカウントでログイン
 *
 * 実プロジェクトには一切触れない（FIRESTORE_EMULATOR_HOST 必須。未設定なら中断）。
 */
import { initializeApp, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

/** 検証用の組織ID。通話の招待は organizationId の一致で判定する */
const EMU_ORG_ID = "emu-org";
const STUDENT_EMAIL = "student@example.com";
const STUDENT_PASSWORD = "password";
/**
 * 管理者アカウント。生徒しか作っていなかったため、管理者画面（生徒詳細の
 * 書類・チャット・添削結果）をローカルで一度も開けなかった。
 * 生徒は managedBy でこの管理者に紐づける（スコーピングを通すため）。
 */
const ADMIN_EMAIL = "admin@example.com";
const ADMIN_PASSWORD = "password";
const PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "demo-coach";

/** 目標800字に対して超過している志望理由書。AI書き換えの字数警告をそのまま再現できる。 */
const OVER_LIMIT_STATEMENT = `私が立命館大学薬学部を志望する理由は、薬剤耐性菌の問題に取り組める薬剤師になりたいからです。高校二年生のとき、祖母が肺炎で入院しました。抗菌薬がなかなか効かず、担当の薬剤師の方が何度も処方を検討し直している姿を病室で見ました。そのとき初めて、薬剤師が単に薬を渡す人ではなく、治療そのものを設計する専門職なのだと知りました。

祖母の退院後、私は薬剤耐性（AMR）について自分で調べ始めました。世界保健機関の報告書を読み、二〇五〇年には薬剤耐性菌による死者が年間一千万人に達する可能性があると知って強い衝撃を受けました。学校の課題研究では「身近な環境における耐性菌の広がり」をテーマに選び、文献調査をもとに校内で発表を行いました。準備の過程で、微生物学と有機化学の両方の知識が必要になることを痛感し、基礎からしっかり学びたいと考えるようになりました。

課題研究では、学校図書館の資料だけでは足りず、大学の公開講座にも参加しました。講師の先生に質問をしたところ、耐性菌は病院の中だけの問題ではなく、家畜への抗菌薬使用や排水を通じて社会全体に広がっているのだと教わりました。自分が想像していたよりもずっと広い問題であることを知り、薬学は化学と医療だけでなく、環境や社会制度にもつながる学問なのだと考えるようになりました。

貴学の薬学部を志望するのは、六年制課程のなかで早期から医療現場に触れる実習が組まれており、チーム医療を実践的に学べるからです。また、感染制御に関する研究室があり、私の関心を深く掘り下げられる環境が整っていると感じました。オープンキャンパスで研究室を訪問した際、大学院生の方から抗菌薬の適正使用について伺い、臨床と研究の両方に軸足を置く姿勢に強く惹かれました。

入学後は、まず有機化学と微生物学の基礎を固め、実習には積極的に参加します。将来は病院薬剤師として感染制御チームに加わり、抗菌薬の適正使用を現場から支えたいと考えています。祖母の入院時に見たあの薬剤師の姿に、私はいつか自分自身が近づきたいのです。`;

/** 【】プレースホルダー入りの下書き。書き換えのプレースホルダー警告を再現できる。 */
const PLACEHOLDER_STATEMENT = `私が総合型選抜で貴学を志望する理由は、【原体験を入力】という経験から、地域医療の課題に取り組みたいと考えるようになったからです。

高校では探究活動に取り組み、【グローバルに関する経験を入力】。この活動を通じて、課題を自分の言葉で定義し直すことの大切さを学びました。

貴学のアドミッションポリシーは主体的に学び続ける姿勢を求めています。【AP確認後に接続を書く】。

入学後は基礎科目を固めたうえで、【原体験】で感じた疑問を研究として掘り下げたいと考えています。`;

async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.error(
      "FIRESTORE_EMULATOR_HOST が未設定です。npm run seed:emu から実行してください（実プロジェクトへの誤投入を防ぐため中断します）。"
    );
    process.exit(1);
  }

  if (getApps().length === 0) initializeApp({ projectId: PROJECT_ID });
  const auth = getAuth();
  const db = getFirestore();

  // 生徒アカウント
  let uid: string;
  try {
    uid = (await auth.getUserByEmail(STUDENT_EMAIL)).uid;
    await auth.updateUser(uid, { password: STUDENT_PASSWORD });
  } catch {
    uid = (
      await auth.createUser({
        email: STUDENT_EMAIL,
        password: STUDENT_PASSWORD,
        displayName: "検証 太郎",
      })
    ).uid;
  }

  // 管理者アカウント
  let adminUid: string;
  try {
    adminUid = (await auth.getUserByEmail(ADMIN_EMAIL)).uid;
    await auth.updateUser(adminUid, { password: ADMIN_PASSWORD });
  } catch {
    adminUid = (
      await auth.createUser({
        email: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
        displayName: "検証 管理者",
      })
    ).uid;
  }

  await db.doc(`users/${adminUid}`).set(
    {
      email: ADMIN_EMAIL,
      name: "検証 管理者",
      role: "admin",
      // 通話は organizationId が一致する相手しか招待できない。
      // 未設定だと発信が 403 になるので、生徒と同じ組織を入れておく。
      organizationId: EMU_ORG_ID,
      createdAt: new Date().toISOString(),
    },
    { merge: true }
  );

  /**
   * 開発時のフォールバック用。requireRole は Admin SDK でトークンを検証できない
   * 開発環境で uid を "dev-user" として admin 扱いにする（src/lib/api/auth.ts）。
   * エミュレータではトークン検証が通らないことがあるため、この経路で API を
   * 検証できるように実体を用意しておく。本番には存在しない。
   */
  await db.doc("users/dev-user").set(
    {
      email: "dev-user@example.com",
      name: "開発ユーザー",
      role: "admin",
      organizationId: EMU_ORG_ID,
      createdAt: new Date().toISOString(),
    },
    { merge: true }
  );

  await db.doc(`users/${uid}`).set(
    {
      email: STUDENT_EMAIL,
      name: "検証 太郎",
      role: "student",
      grade: 3,
      // 機能ゲート（requireFeature）を全部通すため
      plan: "standard",
      documentPackage: { purchased: true },
      // 管理者APIは managedBy でスコープするので、紐づけないと生徒が見えない
      managedBy: adminUid,
      // 通話の招待判定に使う（管理者と同じ組織）
      organizationId: EMU_ORG_ID,
      createdAt: new Date().toISOString(),
    },
    { merge: true }
  );

  // 大学（AP を使う画面のため最低1校）
  await db.doc("universities/ritsumeikan-u").set(
    {
      id: "ritsumeikan-u",
      name: "立命館大学",
      faculties: [
        {
          id: "pharmacy",
          name: "薬学部",
          admissionPolicy:
            "薬学と医療に強い関心を持ち、生命科学の基礎学力を備え、チーム医療の一員として主体的に学び続ける意欲のある人を求めます。",
        },
      ],
    },
    { merge: true }
  );

  // 書類2件（字数警告 / プレースホルダー警告）
  const docs = [
    {
      id: "emu-doc-over-limit",
      title: "立命館大学薬学部 志望理由書（字数超過）",
      content: OVER_LIMIT_STATEMENT,
    },
    {
      id: "emu-doc-placeholder",
      title: "立命館大学薬学部 志望理由書（プレースホルダー入り）",
      content: PLACEHOLDER_STATEMENT,
    },
  ];
  for (const d of docs) {
    await db.doc(`documents/${d.id}`).set(
      {
        userId: uid,
        type: "志望理由書",
        title: d.title,
        content: d.content,
        // 添削済みの点（軸ごとの表示が配点換算になっているかの確認用）
        feedback: {
          apAlignmentScore: 7,
          apAlignmentAssessability: "assessable",
          structureScore: 6,
          originalityScore: 5,
          expressionScore: 6,
          overallFeedback: "志望理由の芯は伝わるが、根拠の具体性が足りない。",
          improvements: ["体験と学びのつながりを一段掘り下げる"],
          apSpecificNotes: "APの「主体的に学び続ける意欲」に触れられている。",
        },
        targetWordCount: 800,
        status: "draft",
        universityId: "ritsumeikan-u",
        facultyId: "pharmacy",
        universityName: "立命館大学",
        facultyName: "薬学部",
        versions: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }

  // 提出書類のセット（2026-11-27）。同じ学部に提出予定の志望理由書・自己推薦書・独自の書類（活動報告書）。
  // 書き分けの欄は、旧形式（others なし）と新形式（others・otherId あり）を両方入れて描画を見る
  const SET_SHI =
    "私は地域の薬局で高齢者の服薬を手伝った経験から、薬を正しく使い続けてもらう仕組みに関心を持った。".repeat(
      4
    );
  const SET_REC =
    "私の強みは、相手の困りごとを聞き取り、手順に落として続けられる形にすることである。".repeat(
      4
    );
  const SET_CUSTOM =
    "高校2年から地域の薬局で、高齢者の服薬カレンダー作りを手伝った。私は聞き取りの担当だった。".repeat(
      4
    );
  const setBase = {
    userId: uid,
    // 本文は約180字。書きかけ扱い（5割未満）にならない目標にする
    targetWordCount: 300,
    feedbackAt: new Date().toISOString(),
    status: "draft",
    universityId: "ritsumeikan-u",
    facultyId: "pharmacy",
    universityName: "立命館大学",
    facultyName: "薬学部",
    versions: [],
    submissionPlanned: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const setFeedback = (pairCheck: Record<string, unknown>) => ({
    coherenceScore: 6,
    insightScore: 6,
    fitScore: 5,
    planScore: null,
    readabilityScore: 7,
    improvements: [],
    languageCorrections: [],
    priorityImprovement: "経験の中で何を判断したかを一文足す。",
    pairCheck,
  });
  await db
    .doc("documents/emu-set-shi")
    .set({
      ...setBase,
      type: "志望理由書",
      title: "立命館大学薬学部 志望理由書（提出予定）",
      content: SET_SHI,
    });
  await db.doc("documents/emu-set-rec").set({
    ...setBase,
    type: "自己推薦書",
    title: "立命館大学薬学部 自己推薦書（提出予定）",
    content: SET_REC,
    feedbackContent: SET_REC,
    feedback: setFeedback({
      companionId: "emu-set-shi",
      companionType: "志望理由書",
      companionTitle: "立命館大学薬学部 志望理由書（提出予定）",
      overlaps: [
        {
          kind: "same_angle",
          thisQuote: SET_REC.slice(0, 20),
          otherQuote: SET_SHI.slice(0, 20),
          advice: "自己推薦書では、聞き取りで本人がどう動いたかに寄せる。",
        },
      ],
      allocation:
        "強みとその証拠を受け持てている。なぜ薬学部かは志望理由書に任せてよい。",
    }),
  });
  await db.doc("documents/emu-set-custom").set({
    ...setBase,
    type: "独自書類",
    customName: "活動報告書",
    question:
      "高校時代に最も力を入れて取り組んだ活動について、内容・役割・得たことを述べてください。",
    title: "立命館大学薬学部 活動報告書",
    content: SET_CUSTOM,
    feedbackContent: SET_CUSTOM,
    feedback: setFeedback({
      companionId: "emu-set-shi",
      companionType: "志望理由書",
      companionTitle: "立命館大学薬学部 志望理由書（提出予定）",
      others: [
        {
          id: "emu-set-shi",
          type: "志望理由書",
          title: "立命館大学薬学部 志望理由書（提出予定）",
        },
        {
          id: "emu-set-rec",
          type: "自己推薦書",
          title: "立命館大学薬学部 自己推薦書（提出予定）",
        },
      ],
      overlaps: [
        {
          kind: "same_sentence",
          thisQuote: SET_CUSTOM.slice(0, 20),
          otherQuote: SET_SHI.slice(0, 20),
          advice: "活動報告書では、カレンダー作りの手順と役割を具体的に書く。",
          otherId: "emu-set-shi",
        },
        {
          kind: "contradiction",
          thisQuote: SET_CUSTOM.slice(20, 40),
          otherQuote: SET_REC.slice(0, 20),
          advice: "担当の書き方を自己推薦書とそろえる。",
          otherId: "emu-set-rec",
        },
      ],
      allocation:
        "活動の内容と役割を受け持てている。強みの意味づけは自己推薦書に任せてよい。",
    }),
  });

  // 添削済みの答案（軸ごとのスコア表示の確認用。配点が均等でない軸を含む）
  await db.doc("essays/emu-essay-reviewed").set(
    {
      userId: uid,
      // 赤ペンの original は本文と一致させる（結果画面の「直すこと」が本文の文を引く）
      ocrText: [
        "オンライン教育の可能性は場所や時間に関わらず、インターネット環境があれば質の高い教育を受けられることだ。オンライン教育はすごく便利だと思います。",
        "この方式を使うことによって、誰もが授業を受けることができるようになるということが期待されます。一方で課題は、通信環境や使う機器によって格差が出てしまうことだ。",
        "私が一番伝えたいことは、通信環境の差をなくしたい。貴学の教育方針に共感しし、志望しました。",
      ].join("\n"),
      targetUniversity: "ritsumeikan-u",
      targetFaculty: "pharmacy",
      topic: "オンライン教育の可能性",
      imageUrl: "",
      status: "reviewed",
      submittedAt: new Date(),
      inputMode: "text",
      // 5軸とも0-10。合計は配点(12/12/11/5/10)で換算した 22.9 → 23
      scores: {
        structure: 5,
        logic: 5,
        expression: 4,
        responsiveness: 5,
        reasoningMaturity: 4,
        apAlignment: 5,
        total: 23,
      },
      feedback: {
        overall:
          "設問が求める骨格は押さえているが、根拠が一般論にとどまり、比較が並べただけで終わっている。",
        goodPoints: ["可能性と課題を別段落に分けている"],
        improvements: [
          "「質の高い教育を受けられる」と言い切っていますが、なぜ質が保てるのかが書かれていません。理由を一つ足しましょう。",
          "比較の観点を1つに絞って対比する",
        ],
        priorityImprovement:
          "利点と課題を並べただけで、どちらを重く見るかが書かれていないよ。\n結論の前に「だから私は〜と考える」を一文置こう。",
        priorityTarget: "improvement",
        repeatedIssues: [],
        improvementsSinceLast: [],
        scoreMaximum: 50,
        // 「あなたの答案から」ラウンド（書き直しドリル）の素材。3件以上ないと出ない
        languageCorrections: [
          {
            location: "第1段落",
            original: "オンライン教育はすごく便利だと思います。",
            suggestion:
              "オンライン教育には、場所を問わず学べるという利点がある。",
            type: "expression",
            reason: "「すごく」は話し言葉。文末も敬体になっている",
          },
          {
            location: "第2段落",
            original:
              "この方式を使うことによって、誰もが授業を受けることができるようになるということが期待されます。",
            suggestion: "この方式なら、誰もが授業を受けられると期待できる。",
            type: "redundancy",
            reason:
              "「〜することができる」「〜ということが」が重なって回りくどい",
          },
          {
            location: "第3段落",
            original: "私が一番伝えたいことは、通信環境の差をなくしたい。",
            suggestion:
              "私が一番伝えたいのは、通信環境の差をなくすべきだということである。",
            type: "grammar",
            reason: "主語「伝えたいことは」と述語「なくしたい」がねじれている",
          },
          {
            location: "第4段落",
            original: "貴学の教育方針に共感しし、志望しました。",
            suggestion: "貴学の教育方針に共感し、志望した。",
            type: "typo",
            reason: "「共感しし」は入力の重複",
          },
        ],
      },
      questionContext: { wordLimit: 800, questionType: "theme" },
    },
    { merge: true }
  );

  // スキルチェック結果（軸ごとのスコア表示の確認用）
  await db.doc(`users/${uid}/skillChecks/emu-skill-check`).set(
    {
      userId: uid,
      category: "medical",
      questionId: "emu-question",
      essayText: "医療従事者の不足について、地域差の観点から論じる。",
      wordCount: 620,
      durationSec: 1800,
      // 5軸とも0-10。合計は配点(12/12/11/5/10)で換算した 26.8 → 27
      scores: {
        structure: 6,
        logic: 5,
        expression: 6,
        responsiveness: 4,
        reasoningMaturity: 5,
        apAlignment: null,
        total: 27,
      },
      rank: "C",
      feedback: {
        overall: "論点は絞れているが、根拠のデータが弱い。",
        goodPoints: ["地域差という観点を明示できている"],
        improvements: ["具体的な数値か事例を1つ入れる"],
        repeatedIssues: [],
        improvementsSinceLast: [],
        scoreMaximum: 50,
      },
      takenAt: new Date(),
      version: "v1",
    },
    { merge: true }
  );

  // 小論文の下書き（一覧のテーマ名表示の確認用）
  await db.doc(`users/${uid}/essayDrafts/emu-draft-theme`).set(
    {
      directText: "書きかけの本文です。",
      topic: "",
      themeId: "society-001",
      universityId: "ritsumeikan-u",
      facultyId: "pharmacy",
      selectedCompoundId: "ritsumeikan-u:pharmacy",
      universityName: "立命館大学",
      facultyName: "薬学部",
      inputMode: "text",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  /**
   * セッション（レッスンシート）の確認用。授業前と授業後の2件。
   * sessions の日付は ISO 文字列、scheduledAt だけ日本時間のタイムゾーン無し（CLAUDE.md §6.5）。
   * assertSessionAccess は createdByAdminId が自分なら通る。
   */
  {
    const now = new Date().toISOString();
    const sessionBase = {
      teacherId: adminUid,
      studentId: uid,
      teacherName: "検証 管理者",
      studentName: "検証 太郎",
      createdByAdminId: adminUid,
      organizationId: EMU_ORG_ID,
      type: "coaching",
      format: "offline",
      duration: 60,
      sharedWithStudent: false,
      createdAt: now,
      updatedAt: now,
    };
    const prepPlan = {
      theme: "志望理由書の「なぜこの学部か」を詰める",
      goal: "この学部でなければならない理由を、自分の経験と学部の特色の2つで言えるようにする",
      questions: [
        "あなたがこの学部で一番学びたいことを一言で言うと？",
        "それは他の大学の同じ学部では学べない？",
        "高2の地域活動で、何に一番違和感を持った？",
        "その違和感を説明するのに、どんな知識が足りなかった？",
        "入学後、最初の1年で何を確かめたい？",
      ],
      cautions: [
        "結論を先に言わせる。前置きから話し始めたら止める",
        "パンフレットの言葉をそのまま使っていたら、自分の言葉で言い直させる",
      ],
      generatedAt: now,
      generatedBy: "ai",
    };
    const practiceQuestions = [
      // 本番の類題と同じ形（PracticeQuestion）。解答例・関連弱点は生徒の画面に写らないことを確かめる用
      {
        id: "pq_p_1",
        type: "essay",
        usage: "lesson",
        title: "地域コミュニティの衰退について、あなたの考えを600字で述べよ",
        relatedWeakness: "抽象語に逃げる",
        modelAnswer: "（解答例）地域コミュニティが衰退している原因は人口減少だけではない。",
        teacherNotes: "結論を1文目に書かせる",
      },
      {
        id: "pq_p_2",
        type: "interview",
        usage: "lesson",
        title: "高2の地域活動で、何に一番違和感を持ちましたか？",
        modelAnswer: "（解答例）空き家の扱いで世代間の意見が割れたことです。",
        followUpQuestions: ["その違和感は今どう説明できますか？"],
      },
      {
        id: "pq_s_1",
        type: "essay",
        usage: "homework",
        title: "空き家の活用について、賛否の両方に触れて400字で述べよ",
      },
    ];
    await db.doc("sessions/emu-session-before").set({
      ...sessionBase,
      status: "scheduled",
      scheduledAt: "2026-12-20T17:00:00",
      prepPlan,
      practiceQuestions,
      notes: "志望理由書の第2稿を持ってくる予定。",
    });
    await db.doc("sessions/emu-session-after").set({
      ...sessionBase,
      status: "completed",
      scheduledAt: "2026-12-05T17:00:00",
      startedAt: "2026-12-05T08:02:00.000Z",
      endedAt: "2026-12-05T08:58:00.000Z",
      prepPlan,
      practiceQuestions,
      notes: "",
      debrief: {
        notes:
          "地域活動の話になると具体的。学部の話になると抽象語ばかりになる。",
        newWeaknessAreas: ["根拠の具体性"],
        nextAgendaSeed: "学部の授業を1つ選んで、自分の問いとつなげる",
        reflectionPoints: [
          "問いを投げた後、待つ時間が短かった",
          "類題を解く時間が取れなかった",
        ],
        capturedAt: now,
      },
      summary: {
        overview:
          "志望理由の核になる経験は固まった。学部の特色との結びつきが次の課題。",
        topicsDiscussed: ["志望理由の核", "地域活動の振り返り"],
        strengths: ["経験の描写が具体的"],
        improvements: ["学部の特色を自分の言葉で説明する"],
        actionItems: [
          {
            task: "シラバスから授業を2つ選ぶ",
            assignee: "student",
            completed: false,
          },
        ],
        generatedAt: now,
        source: "ai",
      },
      lessonTranscript: {
        fullText: "",
        transcribedAt: now,
        segments: [
          {
            speaker: "teacher",
            start: 3,
            text: "今日は志望理由の続きをやろう。",
          },
          {
            speaker: "student",
            start: 8,
            text: "はい、地域活動の話から書き直してきました。",
          },
        ],
      },
    });
  }

  /**
   * 授業の予定（/admin/sessions）の検証用。
   * - コーチプランの生徒3人（作成 API はコーチプランだけ通す）。1人は2人目の管理者の担当
   * - 同じ塾の講師と2人目の管理者、別の塾の管理者と講師（候補に混ざらないことを見る）
   * - 今週の回（講師なし・台本あり/なし・オンライン・模擬面接・9時台）
   * scheduledAt は日本時間のタイムゾーン無し（CLAUDE.md §6.5）。
   */
  {
    const OTHER_ORG_ID = "emu-org-other";
    async function ensureUser(
      email: string,
      displayName: string,
      data: Record<string, unknown>
    ): Promise<string> {
      let id: string;
      try {
        id = (await auth.getUserByEmail(email)).uid;
        await auth.updateUser(id, { password: "password", displayName });
      } catch {
        id = (await auth.createUser({ email, password: "password", displayName })).uid;
      }
      await db.doc(`users/${id}`).set(
        { email, name: displayName, displayName, createdAt: new Date().toISOString(), ...data },
        { merge: true }
      );
      return id;
    }

    const admin2Uid = await ensureUser("admin2@example.com", "田村 管理者", {
      role: "admin",
      organizationId: EMU_ORG_ID,
    });
    const teacherUid = await ensureUser("teacher@example.com", "佐藤 講師", {
      role: "teacher",
      organizationId: EMU_ORG_ID,
    });
    await ensureUser("other-admin@example.com", "別塾 管理者", {
      role: "admin",
      organizationId: OTHER_ORG_ID,
    });
    await ensureUser("other-teacher@example.com", "別塾 講師", {
      role: "teacher",
      organizationId: OTHER_ORG_ID,
    });
    const coachStudent = (managedBy: string, assigned: string[]) => ({
      role: "student",
      grade: 3,
      plan: "coach",
      managedBy,
      assignedTeacherIds: assigned,
      organizationId: EMU_ORG_ID,
    });
    const hinaUid = await ensureUser("sched-1@example.com", "高橋 陽菜", coachStudent(adminUid, [adminUid]));
    const renUid = await ensureUser("sched-2@example.com", "伊藤 蓮", coachStudent(adminUid, [teacherUid]));
    const yuiUid = await ensureUser("sched-3@example.com", "渡辺 結衣", coachStudent(admin2Uid, []));

    // 今週（日本時間の月曜始まり）
    const jstToday = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    const dow = new Date(`${jstToday}T00:00:00Z`).getUTCDay();
    const monday = new Date(Date.parse(`${jstToday}T00:00:00Z`) - ((dow + 6) % 7) * 86_400_000);
    const day = (n: number) => new Date(monday.getTime() + n * 86_400_000).toISOString().slice(0, 10);
    const now = new Date().toISOString();
    const base = {
      createdByAdminId: adminUid,
      organizationId: EMU_ORG_ID,
      type: "general",
      isResearch: false,
      format: "offline",
      duration: 60,
      status: "scheduled",
      sharedWithStudent: false,
      createdAt: now,
      updatedAt: now,
    };
    const sched: Array<[string, Record<string, unknown>]> = [
      ["emu-sched-prep", { studentId: hinaUid, studentName: "高橋 陽菜", teacherId: adminUid, teacherName: "検証 管理者", scheduledAt: `${day(0)}T17:00:00`,
        prepPlan: { theme: "志望理由の核を言葉にする", goal: "30秒で言える", questions: ["一番学びたいことは？"], cautions: [], generatedAt: now, generatedBy: "ai" } }],
      ["emu-sched-online", { studentId: renUid, studentName: "伊藤 蓮", teacherId: teacherUid, teacherName: "佐藤 講師", scheduledAt: `${day(1)}T16:00:00`, format: "online" }],
      ["emu-sched-research", { studentId: hinaUid, studentName: "高橋 陽菜", teacherId: adminUid, teacherName: "検証 管理者", scheduledAt: `${day(2)}T18:00:00`, duration: 90, isResearch: true }],
      ["emu-sched-noteacher", { studentId: yuiUid, studentName: "渡辺 結衣", teacherId: "", teacherName: "", scheduledAt: `${day(3)}T19:00:00`, createdByAdminId: admin2Uid }],
      ["emu-sched-mock", { studentId: renUid, studentName: "伊藤 蓮", teacherId: teacherUid, teacherName: "佐藤 講師", scheduledAt: `${day(4)}T18:00:00`, type: "mock_interview" }],
      ["emu-sched-early", { studentId: hinaUid, studentName: "高橋 陽菜", teacherId: adminUid, teacherName: "検証 管理者", scheduledAt: `${day(5)}T09:30:00` }],
    ];
    // 部屋（ブース1・ブース2 は定員1、面談室は2）。別の塾にも1つ
    const oldRooms = await db.collection("rooms").get();
    for (const d of oldRooms.docs) await d.ref.delete();
    const rooms: Array<[string, Record<string, unknown>]> = [
      ["emu-room-1", { name: "ブース1", capacity: 1, order: 1, organizationId: EMU_ORG_ID }],
      ["emu-room-2", { name: "ブース2", capacity: 1, order: 2, organizationId: EMU_ORG_ID }],
      ["emu-room-3", { name: "面談室", capacity: 2, order: 3, organizationId: EMU_ORG_ID }],
      ["emu-room-other", { name: "他塾の部屋", capacity: 1, order: 1, organizationId: OTHER_ORG_ID }],
    ];
    for (const [id, data] of rooms) {
      await db.doc(`rooms/${id}`).set({ ...data, id, createdByAdminId: adminUid, createdAt: now, updatedAt: now });
    }
    const roomOf: Record<string, string> = {
      "emu-sched-prep": "emu-room-1",
      "emu-sched-research": "emu-room-3",
      "emu-sched-mock": "emu-room-1",
      "emu-sched-early": "emu-room-2",
    };
    for (const [id, data] of sched) {
      await db.doc(`sessions/${id}`).set({ ...base, ...data, roomId: roomOf[id] ?? null });
    }

    // 毎週の授業（定期授業）。渡辺 結衣は無い（「毎週の授業がない生徒」に出る）。
    // 以前の登録（種類 coaching）と止めている登録も1件ずつ
    const tplBase = {
      organizationId: EMU_ORG_ID,
      createdByAdminId: adminUid,
      type: "general",
      isResearch: false,
      format: "offline",
      duration: 60,
      active: true,
      skippedDates: [],
      createdAt: now,
      updatedAt: now,
    };
    const tpls: Array<[string, Record<string, unknown>]> = [
      ["emu-tpl-hina", { studentId: hinaUid, studentName: "高橋 陽菜", teacherId: adminUid, teacherName: "検証 管理者", weekday: 4, startTime: "17:00", roomId: "emu-room-1" }],
      ["emu-tpl-ren", { studentId: renUid, studentName: "伊藤 蓮", teacherId: teacherUid, teacherName: "佐藤 講師", weekday: 2, startTime: "16:00", format: "online", isResearch: true, duration: 90 }],
      ["emu-tpl-legacy", { studentId: hinaUid, studentName: "高橋 陽菜", teacherId: adminUid, teacherName: "検証 管理者", weekday: 6, startTime: "11:00", type: "coaching", isResearch: undefined, skippedDates: undefined }],
      ["emu-tpl-stopped", { studentId: renUid, studentName: "伊藤 蓮", teacherId: teacherUid, teacherName: "佐藤 講師", weekday: 5, startTime: "19:00", active: false }],
    ];
    const oldTpls = await db.collection("recurringClassTemplates").where("organizationId", "==", EMU_ORG_ID).get();
    for (const d of oldTpls.docs) await d.ref.delete();
    for (const [id, data] of tpls) {
      // undefined は「その項目が無い以前の登録」の意味（Firestore は undefined を書けないので外す）
      const doc = Object.fromEntries(Object.entries({ ...tplBase, ...data, id }).filter(([, v]) => v !== undefined));
      await db.doc(`recurringClassTemplates/${id}`).set(doc);
    }
    // 前の試験で一括作成した回は消す（作り直しを確かめるため）
    const made = await db.collection("sessions").where("recurringTemplateId", ">=", "").get();
    for (const d of made.docs) await d.ref.delete();
  }

  console.log("投入しました。");
  console.log(
    `  生徒:   ${STUDENT_EMAIL} / ${STUDENT_PASSWORD}  (uid: ${uid})`
  );
  console.log(
    `  管理者: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}  (uid: ${adminUid})`
  );
  console.log(
    `  /admin/students/${uid}                  … 管理者から見た生徒詳細`
  );
  console.log("  /student/documents/emu-doc-over-limit   … 字数警告の確認");
  console.log(
    "  /student/documents/emu-set-custom       … 独自の書類・提出書類のセットの書き分け"
  );
  console.log(
    "  /student/documents/emu-doc-placeholder  … プレースホルダー警告の確認"
  );
  console.log(
    "  /student/essay/history                  … 下書きのテーマ名表示"
  );
  console.log(
    "  /student/essay/emu-essay-reviewed       … 軸ごとのスコア表示（配点換算）"
  );
  console.log(
    "  /student/skill-check/emu-skill-check    … スキルチェック結果のスコア表示"
  );
  console.log(
    "  /student/essay/lectures                 … 小論文講座（アニメ→ドリル→課題）"
  );
  console.log(
    `  /admin/messages/${uid}  … 「通話」ボタン（LiveKit の鍵が要る）`
  );
  console.log(
    "  /admin/sessions/emu-session-before      … セッション（授業前）"
  );
  console.log(
    "  /admin/sessions/emu-session-after       … セッション（授業後・AIの下書きあり）"
  );
  console.log(
    "  /admin/sessions                         … 授業の予定（今週の回6件。admin2 / teacher / other-admin も password）"
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
