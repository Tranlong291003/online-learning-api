# Online Learning API

REST API cho nền tảng học trực tuyến, xây dựng bằng Express 5. Dự án hỗ trợ chạy **Node.js + PostgreSQL** trên máy phát triển và **Cloudflare Workers + D1** trên môi trường edge.

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5-000000?logo=express)](https://expressjs.com/)
[![Cloudflare](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/)

## Tính năng

- Đăng ký, đăng nhập, làm mới phiên và phân quyền người dùng.
- Quản lý danh mục, khóa học, bài học và đăng ký học.
- Tạo bài kiểm tra, câu hỏi, chấm điểm và xem kết quả; hỗ trợ sinh nội dung bằng AI.
- Đánh giá, lưu khóa học, thông báo, yêu cầu trở thành mentor và thống kê.
- Upload tài liệu, hình ảnh và gửi thông báo đẩy qua Firebase Cloud Messaging.

## Công nghệ

| Thành phần | Công nghệ |
| --- | --- |
| API | Node.js 22+, Express 5 |
| Cơ sở dữ liệu | PostgreSQL hoặc Cloudflare D1 |
| Xác thực | JWT, refresh token và bcrypt |
| AI | OpenAI SDK với provider tương thích OpenAI |
| Upload | Multer, lưu trong cơ sở dữ liệu hoặc Cloudinary |
| Tài liệu và kiểm thử | Swagger UI, `node:test` |

## Yêu cầu

- Node.js phiên bản 22 trở lên và npm.
- PostgreSQL nếu chạy API bằng Node.js.
- Tài khoản Cloudflare và Wrangler nếu triển khai Worker.

Cài dependencies:

```bash
npm ci
```

## Chạy local với PostgreSQL

1. Tạo database PostgreSQL, ví dụ `online_learning_api`.
2. Sao chép `.env.example` thành `.env`, sau đó cấu hình `DATABASE_URL` và `JWT_SECRET`. Nếu dùng các biến `DB_*` thay cho `DATABASE_URL`, hãy để trống hoặc xóa `DATABASE_URL`.
3. Khởi tạo schema và chạy server:

```bash
npm run db:init:pg
npm run dev
```

Dùng `npm start` để chạy không có nodemon. Mặc định API ở `http://localhost:3000`; có thể đổi qua `HOST` và `PORT`.

Tùy chọn, chạy `npm run db:seed:pg` để tạo dữ liệu demo và `npm run db:verify:pg` để kiểm tra database. Chỉ seed vào database dành cho phát triển.

## Chạy local với Cloudflare Workers và D1

1. Sao chép `.dev.vars.example` thành `.dev.vars` và đặt `JWT_SECRET` riêng cho môi trường local.
2. Khởi tạo schema D1 local, sau đó chạy Worker:

```bash
npm run cf:d1:init:local
npm run cf:dev
```

Dùng địa chỉ Wrangler in ra trong terminal, thường là `http://localhost:8787`. Database D1 local tách biệt với database từ xa. Cấu hình Worker và binding `DB` nằm trong [wrangler.jsonc](wrangler.jsonc).

## Tài liệu API

| Đường dẫn | Nội dung |
| --- | --- |
| `/health` | Kiểm tra trạng thái server |
| `/api-docs` | Swagger UI và thử API |
| `/api-docs.json` | OpenAPI JSON |

Các nhóm endpoint chính:

| Tiền tố | Chức năng |
| --- | --- |
| `/api/auth` | Đăng ký, đăng nhập, phiên và mật khẩu |
| `/api/users` | Người dùng |
| `/api/course-categories`, `/api/courses` | Danh mục và khóa học |
| `/api/lessons`, `/api/enrollments` | Bài học và đăng ký học |
| `/api/quizzes`, `/api/questions`, `/api/quiz-results` | Quiz, câu hỏi và kết quả |
| `/api/reviews`, `/api/bookmarks` | Đánh giá và khóa học đã lưu |
| `/api/notifications`, `/api/mentor-requests`, `/api/app-stats` | Thông báo, yêu cầu mentor và thống kê |

Xem thêm [API_DOCUMENTATION.md](API_DOCUMENTATION.md) và [hướng dẫn tích hợp xác thực Flutter](AUTH_INTEGRATION_FLUTTER.md).

## Xác thực

Đăng nhập qua `POST /api/auth/login`, sau đó gửi access token trong header:

```http
Authorization: Bearer <access_token>
```

Khi access token hết hạn, dùng `POST /api/auth/refresh` để làm mới phiên. Thời hạn mặc định là 15 phút cho access token và 30 ngày cho refresh token; cấu hình chi tiết nằm trong `.env.example`. Tài khoản có các vai trò `user`, `mentor`, `admin`; quyền truy cập còn phụ thuộc quyền sở hữu tài nguyên.

## Biến môi trường

Tham khảo đầy đủ trong [.env.example](.env.example) và [.dev.vars.example](.dev.vars.example). Các giá trị trong file mẫu chỉ là ví dụ, cần thay trước khi sử dụng.

| Biến | Công dụng |
| --- | --- |
| `JWT_SECRET` | Khóa ký JWT; dùng giá trị ngẫu nhiên, tối thiểu 32 ký tự. |
| `DATABASE_URL` hoặc `DB_*` | Kết nối PostgreSQL khi chạy Node.js; Worker sử dụng binding D1. |
| `PORT`, `HOST`, `CORS_ORIGIN` | Cấu hình server Node.js và origin được phép. |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | Cấu hình provider AI tương thích OpenAI; cần đủ cả ba để sử dụng tính năng AI. |
| `YOUTUBE_API_KEY` | Tích hợp thông tin video YouTube. |
| `FIREBASE_SERVICE_ACCOUNT_JSON`, `FIREBASE_SERVICE_ACCOUNT_BASE64`, `FIREBASE_SERVICE_ACCOUNT_PATH` | Cấu hình Firebase Admin khi dùng thông báo đẩy. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Lưu file lên Cloudinary nếu được cấu hình. |
| `DEV_API_KEY`, `DEV_API_KEY_UID`, `DEV_API_KEY_ROLE` | Xác thực hỗ trợ phát triển; bị vô hiệu hóa khi `NODE_ENV=production`. |

AI là tính năng tùy chọn: endpoint tạo câu hỏi bằng AI trả về 503 khi thiếu cấu hình; phần giải thích kết quả có cơ chế dự phòng. Firebase chỉ phục vụ thông báo đẩy, không dùng cho đăng nhập.

Không commit `.env`, `.dev.vars`, khóa Firebase hoặc thông tin bí mật khác. Trên Cloudflare, cấu hình secret bằng `npx wrangler secret put <TEN_BIEN>`; cấu hình các biến không bí mật theo môi trường triển khai.

## Kiểm thử

```bash
npm test
```

Bộ kiểm thử dùng `node:test`, mock cơ sở dữ liệu và các dịch vụ bên ngoài. Ngoài ra, các script `api:read`, `api:authz`, `api:coverage`, `api:write` và `api:leftover` phục vụ kiểm tra server đang chạy; xem `scripts/` để biết cấu hình cần thiết.

**Lưu ý:** Một số script kiểm thử live có thể tạo, sửa hoặc xóa dữ liệu. Chỉ chạy trên môi trường và database kiểm thử phù hợp; kiểm tra dữ liệu còn sót bằng `npm run api:leftover`.

## Triển khai Cloudflare

Cấu hình Worker và D1 trong [wrangler.jsonc](wrangler.jsonc), đăng nhập Wrangler và thiết lập các secret cần thiết trước khi triển khai:

```bash
npx wrangler login
npx wrangler secret put JWT_SECRET
npm test
npm run cf:deploy
```

Với database D1 mới, thiết lập schema phù hợp trước khi đưa vào sử dụng. Không chạy lại `npm run cf:d1:apply` trên database đang có dữ liệu nếu chưa kiểm tra tác động. Xem [DEPLOYMENT.md](DEPLOYMENT.md) để biết thêm cấu hình và lưu ý triển khai.

Worker hiện cấu hình giới hạn upload 1,5 MiB mỗi file. File có thể được lưu trong database hoặc trên Cloudinary tùy cấu hình.

## Cấu trúc dự án

```text
src/
  app.js              Express app, middleware và các route
  index.js            Điểm khởi động Node.js
  worker.mjs          Điểm khởi động Cloudflare Worker
  config/             Cấu hình database, AI, xác thực và Swagger
  routes/             Các nhóm API
  controllers/        Xử lý request theo tính năng
  middleware/         Xác thực và phân quyền
  services/           Logic dùng chung và lưu trữ file
  utils/              Các hàm tiện ích
cloudflare/           Schema D1
scripts/              Script database và kiểm thử live
test/                 Kiểm thử tự động
```

## Tác giả và giấy phép

[Tranlong291003](https://github.com/Tranlong291003) · ISC
