/**
 * Lưu file upload trong cơ sở dữ liệu thay vì ghi ra đĩa.
 *
 * Cloudflare Workers không có filesystem bền vững để lưu file upload.
 *
 * Cách làm ở đây: giữ nội dung file trong bảng `uploaded_files` (BLOB trên D1,
 * bytea trên PostgreSQL local) và
 * phục vụ lại qua `GET /uploads/*`. Không cần thêm dịch vụ ngoài, không cần
 * thêm credential, và file tồn tại lâu dài vì CSDL là nguồn chân lý duy nhất.
 *
 * Đổi lại, file nằm chung CSDL nên bị giới hạn kích thước (xem MAX_UPLOAD_MB).
 * Nếu sau này lượng file lớn, chỗ cần thay chỉ là `putFile`/`readFile` — các
 * controller không phải sửa vì chúng chỉ nhận `file.publicPath`.
 */
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const { pool } = require("../config/db.config");

/** Tiền tố công khai của mọi file upload khi lưu trong CSDL. */
const PUBLIC_PREFIX = "/uploads/";

/**
 * Tuỳ chọn CDN ngoài (Cloudinary). Khi cấu hình đủ 3 biến môi trường dưới đây,
 * file upload sẽ được đẩy thẳng lên Cloudinary CDN và trả về link `https://res.cloudinary.com/...`.
 * Nếu chưa cấu hình, file lưu vào bảng `uploaded_files` (D1/PostgreSQL) và phục vụ qua `/uploads/*`.
 */
function getCloudinaryConfig() {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

function getCdnBaseUrl() {
  return (process.env.CDN_BASE_URL || "").trim().replace(/\/+$/, "");
}

function toInternalPublicPath(urlOrPath) {
  if (!urlOrPath || typeof urlOrPath !== "string") return null;
  if (urlOrPath.startsWith(PUBLIC_PREFIX)) return urlOrPath;
  const idx = urlOrPath.indexOf(PUBLIC_PREFIX);
  if (idx !== -1 && /^https?:\/\//i.test(urlOrPath)) {
    return urlOrPath.slice(idx);
  }
  return null;
}

async function uploadToCloudinary({ buffer, mimeType, originalName, dir, publicId }) {
  const cfg = getCloudinaryConfig();
  if (!cfg) return null;

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `online-learning-api/${dir}`;
  const paramsToSign = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}${cfg.apiSecret}`;
  const signature = crypto.createHash("sha1").update(paramsToSign).digest("hex");

  const form = new FormData();
  const blob = new Blob([buffer], { type: mimeType || "application/octet-stream" });
  form.append("file", blob, originalName || `${publicId}`);
  form.append("api_key", cfg.apiKey);
  form.append("timestamp", String(timestamp));
  form.append("folder", folder);
  form.append("public_id", publicId);
  form.append("signature", signature);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/auto/upload`, {
    method: "POST",
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Cloudinary upload failed (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return data.secure_url || data.url;
}

/**
 * Giới hạn kích thước file.
 *
 * D1 giới hạn kích thước một hàng; cấu hình Worker đặt giới hạn upload thấp
 * hơn để file và metadata luôn ghi được trong cùng một hàng.
 */
const MAX_UPLOAD_MB = Math.max(1, Number(process.env.MAX_UPLOAD_MB) || 4);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

/**
 * Thư mục công khai theo tên field của form.
 *
 * Giữ đúng đường dẫn cũ (`/uploads/courses/...`) để các URL đã lưu trong CSDL
 * và trong app đang chạy không bị đổi.
 */
const FIELD_DIRS = {
  icon: "categories",
  thumbnail: "courses",
  pdf: "lessons/pdf",
  slide: "lessons/slides",
  avatar: "avatars",
  image: "mentor_requests",
};

/** Lỗi do client gửi sai (file bị từ chối, quá lớn...) — luôn trả 4xx. */
class UploadRejectedError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "UploadRejectedError";
    this.status = status;
  }
}

/**
 * Phần mở rộng chỉ nhận chữ thường, ngắn và an toàn.
 * Tên file do server sinh nên không thể chứa `../` hay ký tự lạ.
 */
function safeExtension(originalName) {
  const ext = path.extname(String(originalName || "")).toLowerCase();
  return /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : "";
}

/** Tên file ngẫu nhiên, không đoán được, không trùng nhau. */
function makeStoredName(originalName) {
  const unique = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}`;
  return `${unique}${safeExtension(originalName)}`;
}

/**
 * Kiểm tra "chữ ký" (magic bytes) của file ảnh.
 *
 * Chỉ kiểm tra theo đuôi file là chưa đủ: một file văn bản đổi tên thành .png
 * vẫn đi qua `fileFilter` cũ và được phục vụ lại như một ảnh. Ở đây chặn thêm
 * ở tầng nội dung.
 */
function looksLikeImage(buffer, ext) {
  if (!buffer || buffer.length < 4) return false;
  const b = buffer;
  if (ext === ".png") {
    return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  }
  if (ext === ".jpg" || ext === ".jpeg") {
    return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  }
  return false;
}

/**
 * Kiểm tra "chữ ký" (magic bytes) của tài liệu: PDF, PPT, PPTX.
 *
 * Cùng lý do như với ảnh — đuôi file do client đặt nên không đáng tin. Một file
 * thực thi đổi tên thành `.pdf` sẽ đi qua nếu chỉ kiểm tra đuôi.
 */
function looksLikeDocument(buffer, ext) {
  if (!buffer || buffer.length < 8) return false;
  const b = buffer;
  // "%PDF"
  if (ext === ".pdf") {
    return b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
  }
  // .pptx là file ZIP
  if (ext === ".pptx") {
    return b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07);
  }
  // .ppt là định dạng OLE2 (compound file)
  if (ext === ".ppt") {
    return b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
  }
  return false;
}

/** Thư mục chỉ chứa ảnh. */
const IMAGE_DIRS = new Set(["categories", "courses", "avatars", "mentor_requests"]);
/** Thư mục chỉ chứa tài liệu. */
const DOCUMENT_DIRS = new Set(["lessons/pdf", "lessons/slides"]);

/** Kiểm tra nội dung có khớp với thư mục đích hay không. */
function contentMatchesTarget(buffer, ext, dir) {
  if (IMAGE_DIRS.has(dir)) return looksLikeImage(buffer, ext);
  if (DOCUMENT_DIRS.has(dir)) return looksLikeDocument(buffer, ext);
  return true;
}

/** Câu thông báo lỗi theo thư mục đích. */
function rejectMessage(dir) {
  if (IMAGE_DIRS.has(dir)) return "File không phải ảnh JPEG hoặc PNG hợp lệ";
  return "File không đúng định dạng PDF, PPT hoặc PPTX";
}

/**
 * Lọc file theo ĐUÔI file.
 *
 * Chưa có buffer ở bước này (multer gọi fileFilter trước khi đọc xong nội dung),
 * nên phần kiểm tra chữ ký được làm trong `persistFiles`.
 */
function makeFileFilter({ extensions, message }) {
  return (req, file, cb) => {
    if (extensions.test(file.originalname)) return cb(null, true);
    return cb(new UploadRejectedError(message));
  };
}

/**
 * Ghi nội dung file vào CSDL.
 *
 * `ON CONFLICT` để lần upload lại cùng đường dẫn (không xảy ra với tên ngẫu
 * nhiên, nhưng vẫn an toàn) ghi đè thay vì lỗi.
 */
async function putFile({ publicPath, buffer, mimeType, originalName, ownerUid }) {
  await pool.query(
    `INSERT INTO uploaded_files
       (public_path, mime_type, size_bytes, content, original_name, owner_uid)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (public_path) DO UPDATE
       SET content       = EXCLUDED.content,
           mime_type     = EXCLUDED.mime_type,
           size_bytes    = EXCLUDED.size_bytes,
           original_name = EXCLUDED.original_name,
           owner_uid     = EXCLUDED.owner_uid,
           updated_at    = NOW()`,
    [
      publicPath,
      mimeType || "application/octet-stream",
      buffer.length,
      buffer,
      originalName || null,
      ownerUid || null,
    ]
  );
  return publicPath;
}

/**
 * Xoá các file upload theo danh sách đường dẫn công khai.
 *
 * Gọi khi xoá tài nguyên sở hữu file (danh mục, khoá học, bài học, người dùng).
 * Nếu bỏ bước này, mỗi lần xoá tài nguyên sẽ để lại file mồ côi trong
 * uploaded_files — CSDL phình dần mà không ai dọn.
 *
 * Bỏ qua giá trị rỗng và nuốt lỗi có chủ đích: đây là bước dọn dẹp, không được
 * làm hỏng thao tác xoá chính (bản ghi đã bị xoá trước đó rồi).
 *
 * @param {(string|null|undefined)[]} publicPaths
 */
async function deleteFiles(publicPaths) {
  const paths = [...new Set(publicPaths.map(toInternalPublicPath).filter(Boolean))];
  if (paths.length === 0) return 0;

  try {
    const result = await pool.query(
      "DELETE FROM uploaded_files WHERE public_path = ANY($1::text[])",
      [paths]
    );
    return result.rowCount;
  } catch (err) {
    console.warn("Không xoá được file upload:", paths.join(", "), err.message);
    return 0;
  }
}

/** Đọc file theo đường dẫn công khai. Trả về null nếu không có. */
async function readFile(publicPath) {
  const result = await pool.query(
    "SELECT mime_type, content, size_bytes FROM uploaded_files WHERE public_path = $1",
    [publicPath]
  );
  const row = result.rows[0];
  if (!row) return null;

  // ⚠️ D1/SQLite trả cột BLOB về dưới dạng `Blob`, còn PostgreSQL (pg) trả
  // `Buffer`. `Blob` không có `.length` (chỉ có `.size`) và `res.end(blob)` ném
  // lỗi — đó là lý do mọi file upload trả 500 trên production dù đã lưu đúng.
  // Chuẩn hoá về Buffer/Uint8Array ngay ở đây để lớp gọi chỉ phải xử lý một kiểu.
  const content = await toByteBuffer(row.content);
  return {
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
    content,
  };
}

/**
 * Chuẩn hoá nội dung file về Buffer (Node) hoặc Uint8Array (Worker).
 *
 * Nhận: Buffer, Uint8Array, ArrayBuffer, hoặc Blob (D1). Trả về `Uint8Array`
 * để `Buffer.from(...)` / `res.end(...)` đều dùng được ở cả hai môi trường.
 */
async function toByteBuffer(value) {
  if (value == null) return new Uint8Array(0);

  // Blob (D1) — phải await arrayBuffer().
  if (typeof value.arrayBuffer === "function" && typeof value.size === "number") {
    return new Uint8Array(await value.arrayBuffer());
  }
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  // Một số driver trả mảng số cho BLOB.
  if (Array.isArray(value)) return new Uint8Array(value);
  return new Uint8Array(0);
}

/**
 * Middleware: lưu mọi file multer đã nhận vào CSDL rồi gắn `publicPath`.
 *
 * Đặt ngay sau middleware multer trong mỗi route. Vì đây là thao tác bất đồng
 * bộ, lỗi phải được chuyển tiếp qua `next(err)` để rơi vào error handler của
 * app (nơi biến lỗi upload thành 4xx) thay vì treo request.
 *
 * ⚠️ File được ghi TRƯỚC khi controller kiểm tra điều kiện nghiệp vụ (danh mục
 * có tồn tại, người gọi có quyền, đã có yêu cầu treo chưa...). Vì multer chạy
 * trước controller nên không thể biết trước kết quả. Do đó middleware này tự
 * dọn: nếu response cuối cùng là lỗi (>= 400), file vừa ghi sẽ bị xoá.
 * Không có bước này thì mọi lượt gọi bị từ chối đều để lại file mồ côi.
 */
function persistFiles() {
  return async (req, res, next) => {
    try {
      const files = [];
      if (req.file) files.push(req.file);
      if (req.files) {
        if (Array.isArray(req.files)) files.push(...req.files);
        else for (const group of Object.values(req.files)) files.push(...(group || []));
      }

      if (files.length === 0) return next();

      const ownerUid = req.user ? req.user.uid : null;
      const writtenPaths = [];

      for (const file of files) {
        const dir = FIELD_DIRS[file.fieldname] || "misc";
        const ext = safeExtension(file.originalname);

        // Kiểm tra nội dung khớp với thư mục đích (ảnh phải là ảnh, tài liệu
        // phải là PDF/PPT/PPTX). Đuôi file do client đặt nên không đáng tin.
        if (!contentMatchesTarget(file.buffer, ext, dir)) {
          // File đã ghi ở vòng lặp trước cũng phải dọn theo.
          await deleteFiles(writtenPaths);
          throw new UploadRejectedError(rejectMessage(dir));
        }

        const storedName = makeStoredName(file.originalname);
        const internalPath = `${PUBLIC_PREFIX}${dir}/${storedName}`;

        let publicPath;
        if (getCloudinaryConfig()) {
          publicPath = await uploadToCloudinary({
            buffer: file.buffer,
            mimeType: file.mimetype,
            originalName: file.originalname,
            dir,
            publicId: path.basename(storedName, ext),
          });
        } else {
          await putFile({
            publicPath: internalPath,
            buffer: file.buffer,
            mimeType: file.mimetype,
            originalName: file.originalname,
            ownerUid,
          });
          const cdnBase = getCdnBaseUrl();
          publicPath = cdnBase ? `${cdnBase}${internalPath}` : internalPath;
        }
        writtenPaths.push(publicPath);

        // Controller đọc `publicPath`; `filename` giữ lại cho code cũ.
        file.publicPath = publicPath;
        file.filename = path.basename(publicPath);
      }

      // Dọn file nếu controller (chạy sau) từ chối request. Gắn vào sự kiện
      // "finish" nên bắt được MỌI đường trả lỗi mà không phải sửa từng
      // controller.
      res.on("finish", () => {
        if (res.statusCode >= 400) {
          deleteFiles(writtenPaths).catch(() => {});
        }
      });

      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Tạo bộ middleware upload cho một loại file.
 *
 * Trả về mảng `[multer, persistFiles]` nên dùng được nguyên chỗ với cú pháp
 * router cũ: `router.post("/create", upload.single("thumbnail"), controller)`.
 */
function createUploader({ allowedExtensions, message }) {
  const multerInstance = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES },
    fileFilter: makeFileFilter({ extensions: allowedExtensions, message }),
  });

  return {
    single: (fieldName) => [multerInstance.single(fieldName), persistFiles()],
    fields: (defs) => [multerInstance.fields(defs), persistFiles()],
    any: () => [multerInstance.any(), persistFiles()],
  };
}

/**
 * Loại MIME an toàn để phục vụ lại, suy ra từ ĐUÔI FILE chứ không tin
 * `Content-Type` do client gửi lên.
 *
 * Nếu tin client, kẻ tấn công có thể upload nội dung HTML kèm
 * `Content-Type: text/html` rồi dụ người khác mở link `/uploads/...` — trình
 * duyệt sẽ chạy script ngay trên origin của API.
 */
const SAFE_MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".pdf": "application/pdf",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

function safeMimeType(publicPath, fallback) {
  const ext = path.extname(String(publicPath || "")).toLowerCase();
  return SAFE_MIME_BY_EXT[ext] || fallback || "application/octet-stream";
}

module.exports = {
  PUBLIC_PREFIX,
  MAX_UPLOAD_MB,
  MAX_UPLOAD_BYTES,
  UploadRejectedError,
  createUploader,
  persistFiles,
  putFile,
  deleteFiles,
  readFile,
  safeMimeType,
  looksLikeImage,
};
