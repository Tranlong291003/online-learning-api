const { pool } = require("../../config/db.config");
const { sendServerError } = require("../../utils/errorResponse");
const { resolveActorUid } = require("../../middleware/actor");
const { canManageQuiz } = require("../../utils/access");
const {
  askAi,
  isAiConfigured,
  notConfiguredMessage,
} = require("../../config/ai.config");

const ALLOWED_DIFFICULTIES = ["easy", "medium", "hard"];
const MAX_AI_QUESTIONS = 20;

/**
 * Xây dựng system prompt và user prompt cho tác vụ sinh câu hỏi.
 *
 * Khi có `document` (tài liệu nguồn), áp dụng đầy đủ bộ nguyên tắc bám sát
 * tài liệu và bắt buộc trích `evidence` nguyên văn. Khi chỉ có `topic`, vẫn
 * giữ nguyên các tiêu chuẩn chất lượng và định dạng JSON thống nhất.
 */
function buildQuestionPrompts({ topic, document, count, difficulty, type, language }) {
  const hasDocument = Boolean(document);
  const langLabel =
    language === "en"
      ? "tiếng Anh"
      : "tiếng Việt (giữ nguyên thuật ngữ kỹ thuật tiếng Anh nếu tài liệu dùng như vậy)";

  const groundingSection = hasDocument
    ? `Nhiệm vụ: sinh câu hỏi ${type === "tu_luan" ? "tự luận" : "trắc nghiệm"} từ TÀI LIỆU được cung cấp.

## Nguyên tắc bám sát (bắt buộc)
1. CHỈ sử dụng thông tin có trong TÀI LIỆU. Tuyệt đối không dùng kiến thức bên ngoài, không suy đoán, không bịa số liệu, tên riêng, định nghĩa.
2. Mỗi câu hỏi phải trả lời được hoàn toàn bằng một hoặc vài đoạn cụ thể trong TÀI LIỆU.
3. Mỗi câu phải có trường "evidence": trích nguyên văn đoạn trong TÀI LIỆU chứng minh đáp án đúng. Không tìm được evidence thì KHÔNG sinh câu đó.
4. Nếu TÀI LIỆU không đủ thông tin để sinh đủ số câu yêu cầu, hãy sinh ít câu hơn. Không được bịa để đủ số lượng.`
    : `Nhiệm vụ: sinh câu hỏi ${type === "tu_luan" ? "tự luận" : "trắc nghiệm"} theo CHỦ ĐỀ được cung cấp.`;

  const qualitySection =
    type === "tu_luan"
      ? `## Yêu cầu chất lượng câu hỏi
- Câu hỏi rõ ràng, một ý chính, không mơ hồ.
- Câu hỏi phải độc lập: không phụ thuộc vào việc người làm bài đã đọc tài liệu (không viết "theo đoạn văn trên", "theo tài liệu").
- Không hỏi trùng ý giữa các câu; phân bố câu hỏi đều trên các phần nội dung.
- Độ khó theo yêu cầu:
  - easy: nhớ lại thông tin trực tiếp
  - medium: hiểu và diễn giải
  - hard: so sánh, suy luận, áp dụng`
      : `## Yêu cầu chất lượng câu hỏi
- Câu hỏi rõ ràng, một ý duy nhất, không mơ hồ, không có hai đáp án đúng.
- Không dùng các cụm "tất cả đáp án trên", "không có đáp án nào đúng".
- Câu hỏi phải độc lập: không phụ thuộc vào việc người làm bài đã đọc tài liệu (không viết "theo đoạn văn trên", "theo tài liệu").
- Không hỏi trùng ý giữa các câu; phân bố câu hỏi đều trên các phần nội dung.
- Đáp án sai (distractor) phải hợp lý, cùng dạng và độ dài tương đương đáp án đúng, nhưng chắc chắn sai${hasDocument ? " theo tài liệu" : ""}.
- Vị trí đáp án đúng phân bố ngẫu nhiên giữa các lựa chọn (0, 1, 2, 3).
- Độ khó theo yêu cầu:
  - easy: nhớ lại thông tin trực tiếp
  - medium: hiểu và diễn giải
  - hard: so sánh, suy luận, áp dụng${hasDocument ? " trong phạm vi nội dung tài liệu" : ""}`;

  const itemSchema =
    type === "tu_luan"
      ? {
          question: "string",
          difficulty: "easy | medium | hard",
          explanation: "Gợi ý đáp án hoặc tiêu chí chấm ngắn gọn",
          ...(hasDocument ? { evidence: "Trích nguyên văn từ TÀI LIỆU" } : {}),
        }
      : {
          question: "string",
          options: ["string", "string", "string", "string"],
          correct_index: 0,
          correct_index_base: "0",
          difficulty: "easy | medium | hard",
          explanation: "Giải thích ngắn vì sao đáp án đúng và vì sao các đáp án còn lại sai",
          ...(hasDocument ? { evidence: "Trích nguyên văn từ TÀI LIỆU" } : {}),
        };

  const selfCheckSection = hasDocument
    ? `## Tự kiểm tra trước khi trả kết quả
Với mỗi câu, xác nhận: (1) evidence có thật sự nằm trong TÀI LIỆU, (2) chỉ có đúng một đáp án đúng, (3) không có thông tin ngoài tài liệu. Loại bỏ câu nào không đạt.`
    : `## Tự kiểm tra trước khi trả kết quả
Với mỗi câu, xác nhận: (1) câu hỏi rõ ràng, không trùng ý, (2) chỉ có đúng một đáp án đúng, (3) correct_index đếm từ 0 khớp với đáp án đúng trong options.`;

  const systemPrompt = `Bạn là chuyên gia thiết kế câu hỏi kiểm tra. ${groundingSection}

${qualitySection}

## Ngôn ngữ
Viết câu hỏi, đáp án, giải thích bằng ${langLabel}.

## Định dạng đầu ra
Chỉ trả về JSON hợp lệ, KHÔNG kèm markdown, KHÔNG kèm giải thích bên ngoài JSON.
- "correct_index" đếm từ 0 (0..3) và luôn đặt "correct_index_base": "0".

${JSON.stringify({ questions: [itemSchema] }, null, 2)}

Nếu không sinh được câu nào, trả về {"questions": []}.

${selfCheckSection}`;

  const parts = [
    `Hãy sinh tối đa ${count} câu hỏi độ khó "${difficulty}".`,
  ];
  if (topic) parts.push(`Chủ đề: ${topic}`);
  if (hasDocument) parts.push(`TÀI LIỆU:\n"""\n${document}\n"""`);

  return { systemPrompt, userPrompt: parts.join("\n\n") };
}

/**
 * Parse chuỗi JSON trả về từ AI thành mảng câu hỏi.
 * Hỗ trợ cả định dạng chuẩn `{"questions": [...]}` lẫn object đơn lẻ hoặc mảng trực tiếp.
 */
function parseAiQuestions(text) {
  let raw = String(text ?? "").trim();
  if (raw.startsWith("```")) {
    raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  }

  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed;
  if (parsed && Array.isArray(parsed.questions)) return parsed.questions;
  if (parsed && typeof parsed === "object" && typeof parsed.question === "string") {
    return [parsed];
  }
  return null;
}

/**
 * Kiểm tra cấu trúc 1 câu trắc nghiệm và quy đổi `correct_index` về 0-based.
 *
 * Bảo đảm tương thích cả mô hình đếm từ 0 lẫn mô hình đếm từ 1; chỉ gắn
 * `canh_bao` khi giá trị nằm trong khoảng chồng lấn 1..3 và không có
 * `correct_index_base`.
 */
function validateAndNormalizeMcq(q) {
  if (!q || !q.question || typeof q.question !== "string") {
    return { error: "Câu hỏi không hợp lệ" };
  }
  if (!Array.isArray(q.options) || q.options.length !== 4) {
    return { error: "Options phải là mảng có đúng 4 phần tử" };
  }
  if (
    typeof q.correct_index !== "number" ||
    !Number.isInteger(q.correct_index) ||
    q.correct_index < 0 ||
    q.correct_index > 4
  ) {
    return { error: "correct_index phải là số nguyên trong khoảng 0..4" };
  }

  const declared0Based = q.correct_index_base === "0" || q.correct_index_base === 0;
  const declared1Based = q.correct_index_base === "1" || q.correct_index_base === 1;

  let zeroBased;
  let uncertain = false;

  if (declared0Based) {
    zeroBased = q.correct_index;
  } else if (declared1Based) {
    zeroBased = q.correct_index - 1;
  } else if (q.correct_index === 0) {
    zeroBased = 0;
  } else if (q.correct_index === 4) {
    zeroBased = 3;
  } else {
    zeroBased = q.correct_index - 1;
    uncertain = true;
  }

  if (zeroBased < 0 || zeroBased > 3) {
    return { error: "correct_index nằm ngoài khoảng hợp lệ sau khi quy đổi" };
  }

  return { zeroBased, uncertain };
}

const createQuestionFromAi = async (req, res) => {
  const {
    quiz_id,
    topic,
    document,
    content,
    number = 3,
    difficulty,
    type = "trac_nghiem",
    language = "vi",
  } = req.body;

  const cleanTopic = typeof topic === "string" ? topic.trim() : "";
  const cleanDocument =
    typeof document === "string"
      ? document.trim()
      : typeof content === "string"
        ? content.trim()
        : "";

  if (!quiz_id || (!cleanTopic && !cleanDocument)) {
    return res.status(400).json({ error: "Thiếu quiz_id hoặc topic" });
  }

  // Lấy uid từ token; chỉ admin mới được thao tác thay người khác
  const uid = resolveActorUid(req, res, req.body.uid);
  if (!uid) return;

  if (!ALLOWED_DIFFICULTIES.includes(difficulty)) {
    return res.status(400).json({
      error: "Giá trị difficulty không hợp lệ. Chỉ chấp nhận: easy, medium, hard",
    });
  }

  const count = Number(number);
  if (!Number.isInteger(count) || count < 1 || count > MAX_AI_QUESTIONS) {
    return res.status(400).json({
      error: `Số lượng câu hỏi không hợp lệ. Chỉ chấp nhận số nguyên từ 1 đến ${MAX_AI_QUESTIONS}`,
    });
  }

  try {
    // Thiếu cấu hình AI là chuyện của môi trường, không phải lỗi người gọi.
    if (!isAiConfigured()) {
      return res.status(503).json({ error: notConfiguredMessage() });
    }

    // Kiểm tra role
    const roleRes = await pool.query("SELECT role FROM users WHERE uid = $1", [uid]);
    const role = roleRes.rows[0]?.role;
    if (role !== "admin" && role !== "mentor") {
      return res.status(403).json({ error: "Bạn không có quyền tạo câu hỏi AI" });
    }

    // Kiểm tra quiz + quyền sở hữu.
    const access = await canManageQuiz(quiz_id, req.user);
    if (!access.ok) {
      return res.status(access.status).json({ error: access.error });
    }

    const quizType = access.quiz.type;
    if (quizType !== type) {
      return res.status(400).json({
        error: `Loại quiz không khớp: DB là '${quizType}', bạn gửi '${type}'`,
      });
    }

    const { systemPrompt, userPrompt } = buildQuestionPrompts({
      topic: cleanTopic,
      document: cleanDocument,
      count,
      difficulty,
      type,
      language,
    });

    // Sinh toàn bộ danh sách câu hỏi trong 1 lần gọi để tránh trùng ý và phân bố đều nội dung.
    const maxTokens = Math.min(4096, Math.max(1200, count * 350));
    const aiText = await askAi({
      systemPrompt,
      prompt: userPrompt,
      temperature: cleanDocument ? 0.3 : 0.7,
      maxTokens,
    });

    let questions;
    try {
      questions = parseAiQuestions(aiText);
    } catch (err) {
      console.error("Lỗi parse JSON:", aiText);
      return res.status(500).json({ error: "AI trả về không đúng định dạng JSON", raw: aiText });
    }

    if (!Array.isArray(questions)) {
      return res.status(400).json({ error: "AI trả về không phải danh sách câu hỏi hợp lệ" });
    }

    if (questions.length === 0) {
      return res.status(200).json({
        message: "Tài liệu không đủ thông tin để sinh câu hỏi phù hợp",
        topic: cleanTopic || undefined,
        questions: [],
      });
    }

    if (type === "trac_nghiem") {
      for (const q of questions) {
        const check = validateAndNormalizeMcq(q);
        if (check.error) {
          return res.status(400).json({ error: check.error, question: q });
        }
        q._zeroBasedIndex = check.zeroBased;
        q._indexUncertain = check.uncertain;
      }
    } else {
      for (const q of questions) {
        if (!q || !q.question || typeof q.question !== "string") {
          return res.status(400).json({ error: "Câu hỏi không hợp lệ", question: q });
        }
      }
    }

    const inserts = questions.map((q) => ({
      text: `INSERT INTO quiz_questions (quiz_id, question, options, correct_index, created_at)
            VALUES ($1, $2, $3, $4, NOW())
            RETURNING question_id`,
      values: [
        quiz_id,
        q.question,
        type === "trac_nghiem" ? JSON.stringify(q.options) : null,
        type === "trac_nghiem" ? q._zeroBasedIndex : null,
      ],
    }));
    const insertedRows = await pool.batch(inserts);
    const savedQuestions = questions.map((q, index) => {
      const { _zeroBasedIndex, _indexUncertain, correct_index_base, ...publicQuestion } = q;
      const result = insertedRows[index];
      const rows = result?.rows || result?.results || [];
      return {
        ...publicQuestion,
        correct_index_stored: type === "trac_nghiem" ? _zeroBasedIndex : null,
        ...(type === "trac_nghiem" && _indexUncertain
          ? {
              canh_bao:
                "Không xác định chắc chắn cách đánh số đáp án của mô hình; " +
                "đã hiểu theo quy ước 1-based. Vui lòng kiểm tra lại đáp án đúng.",
            }
          : {}),
        question_id: rows[0]?.question_id,
      };
    });

    res.status(201).json({
      message: `✅ Đã tạo thành công ${questions.length} câu hỏi từ AI`,
      topic: cleanTopic || undefined,
      questions: savedQuestions,
    });
  } catch (err) {
    console.error("Lỗi tạo câu hỏi từ AI:", err);

    const upstreamStatus = err?.status || err?.response?.status;
    if (upstreamStatus === 429) {
      return res.status(503).json({
        error:
          "Dịch vụ AI tạm thời không khả dụng (hết hạn mức). Vui lòng thử lại sau hoặc dùng tạo câu hỏi thủ công.",
      });
    }
    if (upstreamStatus === 401 || upstreamStatus === 403) {
      return res.status(503).json({
        error:
          "Dịch vụ AI tạm thời không khả dụng (API key không hợp lệ). Kiểm tra lại AI_API_KEY trong cấu hình.",
      });
    }
    if (upstreamStatus >= 500 || err?.code === "ETIMEDOUT" || err?.code === "ECONNREFUSED") {
      return res.status(503).json({
        error: "Dịch vụ AI tạm thời không khả dụng. Vui lòng thử lại sau.",
      });
    }

    sendServerError(res, "Lỗi khi tạo câu hỏi từ AI", err);
  }
};

module.exports = createQuestionFromAi;
