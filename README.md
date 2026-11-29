# Online Learning API

REST API cho nền tảng học trực tuyến: quản lý tài khoản, khóa học, bài học, ghi danh, tiến độ và bài kiểm tra. Dự án sử dụng **Express 5**, hỗ trợ hai runtime với cùng hệ thống route và controller.

| Môi trường | Runtime | Database | Điểm khởi động |
| --- | --- | --- | --- |
| Production / edge | Cloudflare Workers với `nodejs_compat` | Cloudflare D1 | `src/worker.mjs` |
| Phát triển bằng Node.js | Node.js 22+ | PostgreSQL | `src/index.js` |

Đây là repository backend. Hướng dẫn tích hợp Flutter và tài liệu màn hình frontend nằm trong các tài liệu liên quan ở cuối README.

## Mục lục

- [Tính năng](#tính-năng)
- [Công nghệ và kiến trúc](#công-nghệ-và-kiến-trúc)
- [Cấu trúc dự án](#cấu-trúc-dự-án)
- [Cài đặt và chạy local](#cài-đặt-và-chạy-local)
- [Cấu hình môi trường](#cấu-hình-môi-trường)
- [Sử dụng API](#sử-dụng-api)
- [Database và lưu trữ file](#database-và-lưu-trữ-file)
- [Kiểm thử](#kiểm-thử)
- [Triển khai Cloudflare](#triển-khai-cloudflare)
- [Tài liệu liên quan](#tài-liệu-liên-quan)

## Tính năng

| Nhóm | Chức năng hiện có |
| --- | --- |
| Tài khoản và phiên | Đăng ký email/password, đăng nhập, xem hồ sơ, đổi mật khẩu, refresh token, đăng xuất một hoặc tất cả thiết bị; khóa tạm khi đăng nhập sai nhiều lần. |
| Người dùng và phân quyền | Ba vai trò `user`, `mentor`, `admin`; cập nhật hồ sơ/avatar, xem hồ sơ công khai và danh sách mentor; admin quản lý người dùng, vai trò và trạng thái hoạt động. |
| Danh mục và khóa học | Quản lý danh mục; tạo/sửa/xóa khóa học, thumbnail, giá và giá giảm, trạng thái duyệt; lọc theo trạng thái/danh mục, tìm theo tên khóa học, giảng viên hoặc danh mục. |
| Bài học | Quản lý nội dung, thứ tự bài học, video YouTube, tài liệu PDF và slide PPT/PPTX; xem chi tiết và đánh dấu hoàn thành. |
| Ghi danh và tiến độ | Ghi danh/hủy ghi danh, kiểm tra trạng thái ghi danh, xem khóa học đã đăng ký và tiến độ theo khóa học. |
| Quiz và câu hỏi | Quản lý quiz theo khóa học; tạo câu hỏi thủ công hoặc bằng AI; sửa/xóa câu hỏi. |
| Bài làm và kết quả | Nộp đáp án; tự chấm quiz trắc nghiệm theo thang 0–10 trên tổng số câu của đề; lưu bài chờ chấm với loại quiz khác; chấm điểm thủ công, xem lịch sử và chi tiết kết quả. |
| Lời giải AI | Sinh lời giải cho câu trả lời sai hoặc bỏ trống khi xem kết quả; có cache trong bộ nhớ, timeout và trạng thái lời giải theo từng câu. |
| Đánh giá và bookmark | Tạo/sửa/xóa đánh giá, xem đánh giá theo khóa học; thêm/xóa và xem khóa học đã lưu. |
| Mentor | Gửi yêu cầu nâng cấp kèm hồ sơ; admin xem, duyệt hoặc từ chối yêu cầu. |
| Thông báo và thống kê | Quản lý thông báo, đánh dấu đã đọc, gửi push qua Firebase Cloud Messaging khi có cấu hình; thống kê dành cho admin và mentor. |
| Tài liệu API | Swagger UI, đăng nhập nhanh để gắn token và thử endpoint; xuất OpenAPI JSON. |

**Giới hạn hiện tại:** luồng quên/đặt lại mật khẩu đã có endpoint và token dùng một lần, nhưng chưa tích hợp dịch vụ gửi email. Production không trả token đặt lại trong response, nên cần hoàn thiện phần gửi email để người dùng tự sử dụng luồng này.

## Công nghệ và kiến trúc

| Thành phần | Công nghệ / cách triển khai |
| --- | --- |
| HTTP API | Express 5, CORS, JSON và multipart form |
| Database | `pg` cho PostgreSQL; adapter D1 dịch SQL và chuẩn hóa tham số/kết quả |
| Xác thực | JWT access token; refresh token lưu dạng hash và xoay vòng khi làm mới |
| Mật khẩu | PBKDF2-SHA256 qua Web Crypto; vẫn xác minh bcrypt cũ và nâng cấp hash sau đăng nhập thành công |
| Upload | Multer nhận file trong bộ nhớ; lưu database hoặc Cloudinary tùy cấu hình |
| AI | OpenAI SDK gọi provider tương thích OpenAI qua cấu hình tập trung |
| Tích hợp tùy chọn | YouTube Data API, Firebase Admin / FCM, Cloudinary |
| Tài liệu và test | Swagger UI / OpenAPI, `node:test`, script kiểm thử HTTP live |
| Triển khai edge | Wrangler 4, Cloudflare Workers + D1 |

Request đi qua `app.js` → router → middleware xác thực/phân quyền → controller → service hoặc `pool.query(...)`. Controller chia theo tính năng; service chứa xử lý dùng chung như mật khẩu, token, upload và thông báo.

`src/config/db.config.js` cung cấp cùng giao diện `pool.query(sql, params)` cho hai database. Worker gắn binding `DB` vào adapter D1; Node.js dùng PostgreSQL. Truy vấn tham số hóa dùng `$1`, `$2`, …; adapter xử lý các khác biệt SQL được dự án hỗ trợ và chuyển đổi kiểu dữ liệu khi chạy D1.

## Cấu trúc dự án

```text
online-learning-api/
├── src/
│   ├── app.js                     # Express app, route, upload, Swagger, lỗi
│   ├── index.js                   # Server Node.js, nạp .env
│   ├── worker.mjs                 # Worker, env binding và D1
│   ├── config/
│   │   ├── db.config.js           # Adapter PostgreSQL / D1
│   │   ├── auth.config.js         # JWT, phiên và giới hạn đăng nhập
│   │   ├── ai.config.js           # Client AI và askAi
│   │   ├── firebase.config.js     # Firebase Admin cho FCM
│   │   ├── multer.*.config.js     # Upload theo từng tài nguyên
│   │   └── swagger.*.js           # OpenAPI, schema và giao diện thử API
│   ├── routes/                    # 14 nhóm route dưới /api/*
│   ├── controllers/
│   │   ├── auth/                  # Tài khoản và phiên
│   │   ├── users/                 # Hồ sơ và quản trị người dùng
│   │   ├── courseCategories/      # Danh mục
│   │   ├── courses/               # Khóa học và duyệt trạng thái
│   │   ├── lessons/               # Bài học và hoàn thành bài
│   │   ├── enrollments/           # Ghi danh và tiến độ
│   │   ├── quizzes/               # Quiz
│   │   ├── questions/             # Câu hỏi thủ công / AI
│   │   ├── quizResults/           # Nộp bài, chấm điểm và lời giải
│   │   ├── reviews/               # Đánh giá khóa học
│   │   ├── bookmarks/             # Khóa học đã lưu
│   │   ├── notification/          # Thông báo
│   │   ├── mentorRequest.controller.js
│   │   └── appStats.controller.js
│   ├── middleware/                # Auth, RBAC, ownership và actor
│   ├── services/                  # Token, mật khẩu, auth lookup, file, FCM, YouTube
│   └── utils/                     # Quyền truy cập, ID, lỗi DB, giá khóa học
├── cloudflare/
│   └── d1-schema.sql              # Schema cho D1 mới
├── scripts/
│   ├── migrations/                # SQL bổ sung auth và uploaded_files cho PostgreSQL
│   ├── lib/                       # Tiện ích hỗ trợ script
│   ├── *-postgres.js              # Khởi tạo, seed, kiểm tra PostgreSQL
│   ├── migrate-*.js               # Migration dữ liệu/schema
│   ├── export-d1-snapshot.js       # Xuất snapshot D1
│   ├── live-*.cjs                 # Probe và kiểm thử live
│   └── prod-verify.mjs             # Kiểm thử HTTP theo dữ liệu production
├── test/
│   ├── api/                       # Unit và route contract test
│   ├── helpers/                   # Mock database và dịch vụ ngoài
│   └── live/                      # Regression HTTP và fixture upload
├── database_postgres.sql          # Schema PostgreSQL hiện tại
├── database.sql                   # Schema SQL Server của hệ thống cũ
├── create_user.sql                # Script SQL bổ trợ hệ thống cũ
├── .env.example                   # Mẫu cấu hình Node.js / PostgreSQL
├── .dev.vars.example              # Mẫu secret cho Wrangler local
├── wrangler.jsonc                 # Worker, binding D1, biến và observability
├── render.yaml                    # Cấu hình triển khai Node.js trên Render
├── package.json                   # Dependencies và npm scripts
└── *.md / *.puml                  # Tài liệu và sơ đồ hệ thống
```

File upload cũ trên Node.js có thể nằm trong `src/public/uploads/` (được Git bỏ qua). File mới đi qua `src/services/fileStorage.js`.

## Cài đặt và chạy local

### Yêu cầu chung

- Node.js **22 trở lên** và npm.
- PostgreSQL nếu chọn chạy Node.js; Wrangler đi kèm dev dependency nếu chọn Worker.
- Tài khoản Cloudflare có quyền với Worker/D1 khi triển khai lên Cloudflare.

Tại thư mục gốc repository:

```bash
npm ci
```

Trên Windows PowerShell, có thể dùng `npm.cmd` thay `npm` nếu policy chặn `npm.ps1`.

### Cách 1: Node.js + PostgreSQL

1. Tạo database PostgreSQL riêng cho môi trường phát triển, ví dụ `online_learning_api`.
2. Sao chép `.env.example` thành `.env`.
3. Thay `DATABASE_URL` và `JWT_SECRET` bằng giá trị local. Nếu dùng `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USER`, `DB_PASSWORD`, hãy xóa hoặc để trống `DATABASE_URL` vì biến này được ưu tiên.
4. Thay giá trị mẫu AI/YouTube bằng cấu hình thật hoặc để trống nếu chưa sử dụng.
5. Với database mới, khởi tạo schema và chạy API:

```bash
npm run db:init:pg
npm run dev
```

Mặc định server lắng nghe `0.0.0.0:3000`; truy cập từ máy local:

- API health: <http://localhost:3000/health>
- Swagger UI: <http://localhost:3000/api-docs>
- OpenAPI JSON: <http://localhost:3000/api-docs.json>

`npm start` chạy server không có nodemon. Đổi `HOST` / `PORT` trong `.env` nếu cần.

Tùy chọn cho database dev:

```bash
npm run db:seed:pg
npm run db:verify:pg
```

Seed tạo/cập nhật tài khoản demo và nội dung học tập; mật khẩu lấy từ `SEED_DEMO_PASSWORD`. Có thể đăng nhập bằng `admin@example.com`, `mentor1@example.com` hoặc `student1@example.com` sau khi seed. Nút tài khoản demo trên Swagger có thể dùng bộ tài khoản khác; với seed local, nhập email và mật khẩu thủ công.

Với PostgreSQL cũ, kiểm tra schema trước khi dùng `db:migrate:auth` hoặc `db:migrate:uploads`. Lệnh khởi tạo dùng `CREATE TABLE IF NOT EXISTS`, không tự bổ sung mọi cột còn thiếu vào bảng đã tồn tại.

### Cách 2: Cloudflare Worker + D1 local

1. Sao chép `.dev.vars.example` thành `.dev.vars` và đặt `JWT_SECRET` riêng cho local.
2. Điền cấu hình AI thật hoặc để trống cả ba biến AI nếu chưa sử dụng.
3. Khởi tạo D1 local lần đầu rồi chạy Worker:

```bash
npm run cf:d1:init:local
npm run cf:dev
```

Truy cập URL Wrangler in ra, thường là <http://localhost:8787>. D1 local tách biệt với D1 remote và không được seed bởi `db:seed:pg`. Schema D1 không dùng `IF NOT EXISTS`, vì vậy không chạy lại lệnh khởi tạo khi database local đã có schema.

`wrangler.jsonc` đang đặt `NODE_ENV=production`, nên Worker local cũng dùng hành vi production, bao gồm vô hiệu hóa dev API key và không trả reset token. Worker local dùng `.dev.vars`; cấu hình PostgreSQL trong `.env` dành cho runtime Node.js.

## Cấu hình môi trường

Hai file mẫu là điểm bắt đầu; một số tùy chọn dưới đây chỉ được khai báo trong code.

| Nhóm biến | Ý nghĩa |
| --- | --- |
| `DATABASE_URL` hoặc `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USER`, `DB_PASSWORD`, `DB_SSL` | Kết nối PostgreSQL cho Node.js và script PostgreSQL. Worker dùng binding D1 `DB`. |
| `HOST`, `PORT`, `NODE_ENV` | Địa chỉ server Node.js và chế độ môi trường. |
| `JWT_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE` | Khóa ký và kiểm tra access token. Dùng secret ngẫu nhiên đủ mạnh, khuyến nghị ít nhất 32 ký tự. |
| `ACCESS_TOKEN_TTL` | Thời hạn access token, mặc định `15m`. |
| `REFRESH_TOKEN_TTL_DAYS`, `REFRESH_TOKEN_TTL_DAYS_REMEMBER` | Thời hạn refresh token thường / ghi nhớ đăng nhập, mặc định 30 / 90 ngày. |
| `PASSWORD_MIN_LENGTH`, `MAX_LOGIN_ATTEMPTS`, `LOGIN_LOCK_MINUTES`, `RESET_TOKEN_TTL_MINUTES` | Mặc định: tối thiểu 6 ký tự; khóa sau 10 lần sai, thời gian khóa 15 phút; reset token sống 15 phút. |
| `CORS_ORIGIN` | Origin client được phép; khi không đặt, middleware CORS cho phép mọi origin. |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | Cần đủ ba giá trị thật để gọi AI. File mẫu minh họa DeepSeek; tên model do môi trường quyết định. |
| `YOUTUBE_API_KEY` | Lấy thông tin video YouTube. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Credentials Firebase Admin cho FCM; dùng cách này trên Worker. Node.js còn hỗ trợ `FIREBASE_SERVICE_ACCOUNT_BASE64` hoặc `FIREBASE_SERVICE_ACCOUNT_PATH`. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Bật lưu file lên Cloudinary khi đủ cấu hình. |
| `CDN_BASE_URL` | Tiền tố URL cho file lưu database; không tự tạo CDN hay chuyển file sang nơi lưu trữ khác. |
| `MAX_UPLOAD_MB` | Giới hạn mỗi file tính theo MiB; code mặc định 4, cấu hình Worker hiện đặt 1.5. |
| `DEV_API_KEY`, `DEV_API_KEY_UID`, `DEV_API_KEY_ROLE` | Bypass xác thực cho phát triển khi được cấu hình và `NODE_ENV` khác `production`. |
| `SEED_DEMO_PASSWORD` | Mật khẩu chung cho tài khoản seed PostgreSQL; chỉ dùng trên database dev/demo. |

Mật khẩu mới dùng PBKDF2-SHA256, không dùng `BCRYPT_ROUNDS` để quyết định số vòng hash. Biến bcrypt còn trong cấu hình cũ; không nên dùng nó để suy ra thuật toán đang chạy.

Không commit `.env`, `.dev.vars`, service account hoặc secret. Trên Worker, đặt secret bằng Wrangler; biến không bí mật và binding nằm trong cấu hình triển khai. Danh sách biến chuyển vào `process.env` nằm trong `src/worker.mjs`.

## Sử dụng API

### Xác thực và quyền truy cập

Gọi `POST /api/auth/register` hoặc `POST /api/auth/login` với email/password để nhận `access_token`, `refresh_token` và thông tin người dùng. Gửi access token vào các endpoint được bảo vệ:

```http
Authorization: Bearer <access_token>
```

Khi gặp `401` với `code: TOKEN_EXPIRED`, gọi `POST /api/auth/refresh` với body `{"refresh_token":"<refresh_token>"}`. Refresh token được xoay vòng: client phải lưu cặp token mới sau mỗi lần refresh.

- `GET /api/auth/me`: hồ sơ tài khoản đang đăng nhập.
- `POST /api/auth/change-password`: đổi mật khẩu.
- `POST /api/auth/logout`: thu hồi phiên qua `refresh_token`, hoặc mọi phiên với `all_devices: true`; route yêu cầu Bearer token.
- `POST /api/auth/forgot-password` và `POST /api/auth/reset-password`: luồng reset token; xem giới hạn gửi email ở phần tính năng.

Middleware lấy vai trò và trạng thái hoạt động từ database khi xác thực. Quyền thao tác còn phụ thuộc chủ sở hữu tài nguyên và trạng thái ghi danh; truyền `uid` hoặc `role` trong body không tự cấp quyền. Các nhóm nghiệp vụ dưới đây yêu cầu xác thực, kể cả đọc danh mục/khóa học và hồ sơ công khai. `/api/users/create` và `/api/users/login` là alias tương thích cho đăng ký/đăng nhập.

### Các nhóm endpoint

| Tiền tố | Phạm vi |
| --- | --- |
| `/api/auth` | Tài khoản, token, phiên và mật khẩu |
| `/api/users` | Hồ sơ, mentor và quản trị người dùng |
| `/api/course-categories` | Danh mục khóa học |
| `/api/courses` | Khóa học, tìm kiếm và trạng thái duyệt |
| `/api/lessons` | Bài học, tài liệu và đánh dấu hoàn thành |
| `/api/enrollments` | Ghi danh, khóa học đã đăng ký và tiến độ |
| `/api/quizzes` | Quiz theo khóa học |
| `/api/questions` | Câu hỏi thủ công và câu hỏi AI |
| `/api/quiz-results` | Nộp bài, chấm điểm, lịch sử và lời giải |
| `/api/reviews` | Đánh giá khóa học |
| `/api/bookmarks` | Khóa học đã lưu |
| `/api/notifications` | Thông báo của người dùng |
| `/api/mentor-requests` | Yêu cầu trở thành mentor và phê duyệt |
| `/api/app-stats` | Thống kê theo vai trò qua `POST /api/app-stats` |

Xem method, đường dẫn cụ thể, field multipart và body mẫu tại `/api-docs`. OpenAPI được dựng từ router cùng schema khai báo trong `src/config/swagger.*.js`; `/api-docs.json` có thể nhập vào công cụ hỗ trợ OpenAPI.

### AI và tích hợp tùy chọn

- AI đi qua `src/config/ai.config.js`. Khi thiếu cấu hình, endpoint sinh câu hỏi trả `503`; vẫn có thể tạo câu hỏi thủ công.
- Chi tiết kết quả có `explanation` và `explanation_status` theo câu. Khi AI không khả dụng, lỗi hoặc timeout, lời giải có thể là `null` và trạng thái `unavailable`; dữ liệu kết quả vẫn được trả về.
- Dùng `GET /api/quiz-results/:result_id?explanations=0` để bỏ qua việc sinh lời giải AI.
- Firebase chỉ dùng cho push notification FCM. Hệ thống đăng nhập do API tự quản lý, không dùng Firebase Auth.

## Database và lưu trữ file

Hai schema hiện có 16 bảng, chia theo nghiệp vụ:

| Nhóm | Bảng |
| --- | --- |
| Tài khoản và phiên | `users`, `refresh_tokens`, `password_resets` |
| Nội dung học tập | `course_categories`, `courses`, `lessons` |
| Ghi danh và tiến độ | `enrollments`, `lesson_progress` |
| Kiểm tra | `quizzes`, `quiz_questions`, `quiz_results` |
| Tương tác và quản trị | `course_reviews`, `bookmarks`, `notifications`, `upgrade_requests` |
| File | `uploaded_files` |

Nguồn schema: `database_postgres.sql` cho PostgreSQL; `cloudflare/d1-schema.sql` cho D1. `database.sql` và script `db:migrate:sqlserver-to-pg` phục vụ hệ thống SQL Server cũ, không phải đường chạy API hiện tại.

Upload nhận ảnh JPEG/PNG và tài liệu PDF/PPT/PPTX theo từng endpoint, kiểm tra phần mở rộng và chữ ký nội dung. Mặc định file nằm trong `uploaded_files`; `GET /uploads/...` phục vụ dữ liệu với MIME an toàn và `X-Content-Type-Options: nosniff`. Node.js có fallback đọc file tĩnh cũ từ `src/public/uploads/`.

Nếu có đủ cấu hình Cloudinary, service đẩy file lên Cloudinary và trả URL tương ứng. Worker hiện giới hạn **1.5 MiB/file** trong `wrangler.jsonc`; request JSON và URL-encoded có giới hạn body **1 MiB** riêng trong `app.js`.

## Kiểm thử

### Bộ kiểm thử tự động

```bash
npm test
```

Lệnh chạy `test/api/*.test.js` bằng `node:test`, gồm auth, phân quyền, route contract, các nhóm nghiệp vụ, Swagger và dịch SQL D1. Các test dùng mock database/dịch vụ ngoài, mở cổng HTTP loopback tạm thời. Kết quả pass không thay thế kiểm thử trên PostgreSQL/D1 thật hay tích hợp client. Hiện `package.json` không khai báo script lint hoặc build riêng.

### Script live và công cụ database

| Lệnh / file | Mục đích |
| --- | --- |
| `npm run api:smoke`, `npm run api:test:live` | Smoke và kiểm thử HTTP qua PowerShell |
| `npm run api:read`, `npm run api:authz` | Probe đọc dữ liệu và phân quyền |
| `npm run api:write`, `npm run api:sweep`, `npm run api:coverage`, `npm run api:e2e` | Các bộ kiểm thử live có thao tác ghi |
| `npm run api:leftover` | Kiểm tra dữ liệu còn lại sau test |
| `npm run api:live` | Regression HTTP tại `test/live/api-live-regression.mjs`; dùng `API_BASE`, mặc định `http://localhost:3000` |
| `node scripts/prod-verify.mjs` | Kiểm thử HTTP theo dữ liệu hiện có; mặc định trỏ production, có tạo/sửa/xóa dữ liệu kiểm thử |
| `npm run db:init:pg`, `npm run db:seed:pg`, `npm run db:verify:pg` | Khởi tạo, seed và kiểm tra PostgreSQL |
| `npm run db:migrate:auth`, `npm run db:migrate:uploads` | Bổ sung schema vào PostgreSQL cũ |

Đọc cấu hình trong từng script trước khi chạy: một số dùng `PROBE_BASE`, một số dùng `API_BASE`, có script chứa ID/tài khoản cố định và cần truy cập PostgreSQL trực tiếp. `api:live` không mặc nhiên phù hợp với database vừa seed. Không coi các script này là một bộ kiểm thử dùng được trên mọi môi trường mà không cấu hình.

**Riêng `api:cleanup` có thể xóa toàn bộ dữ liệu trong nhiều bảng**, không chỉ dữ liệu do test tạo. Chỉ dùng trên database dev/demo có thể bỏ đi sau khi kiểm tra phạm vi; không dùng để dọn production.

## Triển khai Cloudflare

`wrangler.jsonc` khai báo Worker `lms`, entrypoint `src/worker.mjs`, binding `DB` tới D1 `lms`, `nodejs_compat` và observability cho log/trace.

1. Kiểm tra tài khoản Cloudflare, Worker và D1 đích trong `wrangler.jsonc`. Nếu dùng tài khoản khác, tạo D1 riêng và cập nhật binding/database ID tương ứng.
2. Đăng nhập và đặt secret bắt buộc:

```bash
npx wrangler login
npx wrangler secret put JWT_SECRET
```

3. Cấu hình thêm AI, YouTube, Firebase hoặc Cloudinary nếu sử dụng. AI cần cả `AI_BASE_URL`, `AI_MODEL` và secret `AI_API_KEY`; `.dev.vars` không phải cấu hình production.
4. Với **D1 mới**, chuẩn bị schema trước khi chạy API. `npm run cf:d1:apply` thực thi schema trên **remote**; chỉ chạy sau khi kiểm tra đúng database đích. Không chạy lại schema khởi tạo trên database production đang có dữ liệu.
5. Kiểm tra và triển khai:

```bash
npm test
npx wrangler deploy --dry-run
npm run cf:deploy
```

Sau deploy, kiểm tra `/health`, `/api-docs.json`, giao diện `/api-docs` và các luồng đăng nhập/quyền truy cập trên URL triển khai. `/health` chỉ trả trạng thái HTTP server, không truy vấn database nên chưa đủ chứng minh D1 hoặc dịch vụ ngoài hoạt động.

Xem [DEPLOYMENT.md](DEPLOYMENT.md) để biết thêm thông tin vận hành và địa chỉ triển khai được ghi nhận. Tài liệu triển khai và báo cáo kiểm chứng là thông tin tại thời điểm viết, không tự xác nhận trạng thái production hiện tại.

## Tài liệu liên quan

| Tài liệu | Nội dung |
| --- | --- |
| [API_DOCUMENTATION.md](API_DOCUMENTATION.md) | Tài liệu API bổ sung; đối chiếu router/OpenAPI khi tích hợp |
| [AUTH_INTEGRATION_FLUTTER.md](AUTH_INTEGRATION_FLUTTER.md) | Hướng dẫn tích hợp xác thực trên Flutter |
| [FE_FEATURES_AND_SCREENS.md](FE_FEATURES_AND_SCREENS.md) | Chức năng và màn hình phía frontend |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Cấu hình và lưu ý triển khai |
| [VERIFICATION_REPORT.md](VERIFICATION_REPORT.md) | Báo cáo kiểm chứng đã ghi nhận |
| [QUESTIONS.md](QUESTIONS.md) | Các câu hỏi và nội dung cần làm rõ |
| [system_diagram.puml](system_diagram.puml), [component_diagram.puml](component_diagram.puml) | Sơ đồ hệ thống và thành phần bằng PlantUML |
| [AGENTS.md](AGENTS.md) | Quy tắc làm việc và phát triển trong repository |

Giấy phép khai báo trong `package.json`: **ISC**.
