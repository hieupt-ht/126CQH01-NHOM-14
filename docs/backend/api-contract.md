> **Chốt01/11:** Cloudinary authenticated là storage MVP, không bắt buộc credential khi generation tắt và chưa cấu hình cloud. [Quyết định hiện hành](../technical-baseline/09-CLOUDINARY-DECISION.md) thay các lựa chọn provider cũ bên dưới.

> **Implementation30/10:** Endpoint/DTO/cookie/schema thực thi mới được ghi tại [08-IMPLEMENTATION-STATUS](../technical-baseline/08-IMPLEMENTATION-STATUS.md). Đọc08 trước các proposal/lịch sử bên dưới.

> **Cập nhật 30/10/2026:** Đọc [baseline kỹ thuật mới](../technical-baseline/README.md) trước. Các lựa chọn Gemini/local làm storage cuối trong nội dung bên dưới là lịch sử và đã được thay bởi hướng FLUX/cloud. API/schema tương thích vẫn được giữ; Azure Blob private đã chốt, có adapter/migration để đổi Cloudinary theo baseline07. Không dùng đề xuất cũ để tự bật dịch vụ hoặc sửa code.

# REST API Contract — bản thiết kế đề xuất

## Cuộc tạo ảnh (threads) — CONFIRMED 10/12/2026

Chủ dự án cho phép mở tính năng này trước nghiệm thu. Mọi endpoint dưới `/api/v1`, cần session + Origin; PATCH/DELETE/POST cần thêm `X-CSRF-Token`. Mọi truy vấn lọc theo user của session và `hiddenAt: null`; cuộc không tồn tại, của người khác, đã ẩn hoặc id sai dạng đều trả cùng `404 NOT_FOUND`. Không nhận `userId` từ client.

| Method / endpoint | Request | Thành công | Lỗi chính |
|---|---|---|---|
| `GET /threads` | `?cursor=&limit=` (mặc định 20, tối đa 50) | `200 { items: ThreadDto[], nextCursor }`, sắp `lastActivityAt` giảm dần rồi `_id` | `400 VALIDATION_ERROR`/`INVALID_CURSOR`, `401` |
| `GET /threads/:id` | — | `200 ThreadDto` | `401`, `404` |
| `GET /threads/:id/generations` | `?cursor=&limit=` | `200 { items: (JobDto + imageDeleted)[], nextCursor }`, mới nhất trước theo `createdAt`, `_id` | `400`, `401`, `404` |
| `PATCH /threads/:id` | `{ "title": "..." }` (trim, 1–120, strict) | `200 ThreadDto` | `400`, `401`, `403`, `404` |
| `DELETE /threads/:id` | — | `204`; chỉ đặt `hiddenAt`. Job/ảnh vẫn ở Lịch sử/Thư viện; job đang chạy vẫn chạy và tự giải phóng khóa | `401`, `403`, `404` |
| `POST /threads/:id/fork` | `{ "generationId": "<24 hex>" }` (strict) | `201 ThreadDto` của cuộc mới: `seedImageId` = ảnh của job, `forkedFrom`, tên `<tên gốc> (nhánh)`. Không tạo job, không trừ lượt, không gọi provider/Cloudinary | `400`, `401`, `403`, `404` (job không thuộc cuộc, chưa `succeeded`, ảnh đã xóa) |
| `POST /generations` | Thêm `threadId` tùy chọn (JSON hoặc field multipart, chuỗi 24 hex) | `202 JobDto` có `threadId`. Không có `threadId` → server tạo cuộc mới; có → cuộc phải thuộc user và chưa ẩn | `404 NOT_FOUND` (cuộc không thấy hoặc sai dạng, không trừ lượt), `409 THREAD_BUSY`, `409 TOO_MANY_ACTIVE_GENERATIONS`, `503 CONTINUATION_IMAGE_UNAVAILABLE` |

`ThreadDto`: `{ id, title, createdAt, lastActivityAt, activeGenerationId: string|null, seedImageId: string|null, forkedFrom: { threadId, title? }|null, coverImageUrl: string|null }`. `forkedFrom.title` bị bỏ khi cuộc gốc đã ẩn. `coverImageUrl` = `/api/v1/images/<id>/content` của ảnh thành công mới nhất chưa xóa trong cuộc, nếu không thì ảnh seed (nếu chưa xóa), nếu không thì null.

`JobDto` (POST/GET `/generations`, `/generations/:id`, `/threads/:id/generations`) thêm `threadId` (string chỉ khi cuộc thuộc user và chưa ẩn; null với job cũ hoặc cuộc đã ẩn) và `continuedFromImageId` (ảnh trước được server dùng làm ảnh tham chiếu đầu tiên, hoặc null). `GET /generations/:id` vẫn đọc được job của cuộc đã ẩn để poll tiếp.

Mã lỗi mới: `THREAD_BUSY` (409, cuộc đang có job chưa xong), `TOO_MANY_ACTIVE_GENERATIONS` (409, tối đa 3 job chưa xong/user), `CONTINUATION_IMAGE_UNAVAILABLE` (503, chưa đọc được ảnh trước; chưa tạo job, chưa trừ lượt). `GENERATION_IN_PROGRESS` (409) nay là cooldown 3 giây giữa hai lần gửi của cùng user.


## Ảnh tham chiếu cho generation — CONFIRMED 08/11/2026

`POST /api/v1/generations` tiếp tục nhận JSON `{prompt, aspectRatio?, style?}` cho text-only. Với 1–4 ảnh đầu vào, nhận `multipart/form-data` gồm `prompt`, `aspectRatio`, `style`, các field lặp `referenceImageSha256` và `referenceImage` binary theo cùng thứ tự. Mỗi file tối đa 10 MiB, PNG/JPEG/WebP tĩnh, cạnh tối đa4096px. Request cùng dùng session + Origin + CSRF + `Idempotency-Key`; prompt/options/hash theo thứ tự là fingerprint của intent và cùng một key với payload khác trả409.

BE xác thực bytes/hash/MIME/decoded image, xoay orientation, bỏ metadata và chuẩn hóa PNG tối đa511×511. Model của intent ảnh tham chiếu là `@cf/black-forest-labs/flux-2-klein-4b`; text-only giữ FLUX.1 Schnell. Source chỉ nằm trong checkpoint dir private, đặt file theo ObjectId server và giữ đến khi output inference được checkpoint; không lưu bytes/Base64 trong MongoDB hoặc Cloudinary. Generation lưu hash/width/height/format; DTO chỉ trả `usedReferenceImage`. Ảnh nguồn không vào thư viện; output theo lifecycle ảnh hiện có.

Retry cùng key sau reload có thể gửi JSON với `referenceImageSha256` (mảng theo thứ tự) và không gửi lại bytes. Chỉ replay nếu job cùng user/key/hash đã có; nếu chưa có, trả400 `REFERENCE_IMAGE_REQUIRED`, giữ pending intent để FE yêu cầu chọn/dán lại đúng bộ ảnh. Không gọi inference thứ hai do retry. Lỗi file trả `400/413/415`; file input sai hoặc thiếu không tạo job/quota.

**CONFIRMED — profile/avatar 04/11/2026:** bổ sung PUT/GET
`/api/v1/users/me/avatar` theo yêu cầu chủ dự án; PUT nhận binary PNG/JPEG/WebP
tĩnh tối đa2MiB và4096px, session/Origin/CSRF, lưu WebP riêng tư. GET scope theo
session, private/no-store. User DTO thêm avatarUrl backend hoặc null; không trả
storage descriptor/URL ký. PATCH users/me vẫn chỉ đổi displayName; email chỉ đọc.
Chi tiết CAS, rate limit, cleanup và lỗi trong contract FE/BE hiện hành.

**Trạng thái:** tài liệu contract; auth hiện được triển khai. API prefix `/api/v1`, JWT HS256 trong HttpOnly cookie cùng MongoDB session revocation, FLUX/Cloudflare và Cloudinary authenticated image storage là **CONFIRMED** (JWT decision 01/11/2026). PRD cũ giữ lại các yêu cầu nghiệp vụ gốc.

## 1. Quy ước chung

- **CONFIRMED — D2:** tên hiển thị trong request, user DTO và MongoDB là `displayName`.
  `name` trong PRD cũ chỉ là thuật ngữ lịch sử, không phải alias API.
  Register nhận `displayName`, login/me trả `data.user.displayName`, profile PATCH nhận `{displayName}`.
  Xem [bảng ánh xạ và bằng chứng code](database-design.md#user-display-name-contract).
  Không rename field hoặc migrate DB trong thay đổi tài liệu này.
- Base URL: `/api/v1`. Mọi endpoint trong bảng là relative path dưới prefix này. JSON UTF-8; thời gian ISO-8601 UTC. Không nhận `userId`, provider, model, quota hoặc secret từ client.
- Auth: JWT HS256 đặt trong HttpOnly cookie; `JWT_SECRET` server-side, cookie `Secure` trên HTTPS, `SameSite=Lax` theo cấu hình hiện hành. Mỗi request kiểm tra chữ ký, issuer, audience, expiry, `sub`/`jti` và active `sessions` record. Mọi route cá nhân cần JWT + session hợp lệ trừ register/login.
- Cookie-authenticated unsafe methods yêu cầu origin validation và synchronizer CSRF token qua `X-CSRF-Token`; `GET /auth/csrf` cấp token gắn với JWT cookie. Register/login cũng kiểm tra Origin và rate limit. Exact deployment origin và key-rotation policy còn OPEN QUESTION.
- Phân trang cursor ổn định theo `(createdAt, _id)`; `limit` mặc định 20, tối đa 50. Không nhận Mongo filter/sort tùy ý. Search/date filters/favorite chỉ P1.
- Thành công generation là async: `POST` trả `202 Accepted`, không phải xác nhận ảnh đã tạo. Chỉ `succeeded` sau khi file và metadata lưu được.
- Tất cả resource read/update/delete/download kiểm tra ownership server-side. Missing và not-owned có cùng `404` response để tránh enumeration.

### Response envelopes

```json
{ "success": true, "data": {} }
```

```json
{ "success": false, "error": { "code": "INVALID_PROMPT", "message": "Mô tả chưa hợp lệ.", "fields": { "prompt": "Bắt buộc." } } }
```

Không trả stack trace, hash mật khẩu, provider secret, storage credential, nội dung file Base64 hoặc internal URL. Các mã lỗi giữ ổn định; message là tiếng Việt thân thiện.

## 2. P0 endpoints

### Auth

| Method / endpoint | Auth | Request | Thành công | Lỗi chính | Consumer |
|---|---|---|---|---|---|
| `POST /auth/register` | Public + Origin check + rate limit | `{ "displayName": "Linh", "email": "linh@example.test", "password": "..." }` | `201` `{ user: { id, displayName, email, createdAt } }`; không tự đăng nhập | `400 VALIDATION_ERROR`, `409 EMAIL_IN_USE`, `429 RATE_LIMITED` | RegisterPage |
| `POST /auth/login` | Public + Origin check + rate limit | `{ "email": "linh@example.test", "password": "..." }` | `200` `{ user: { id, displayName, email }, csrfToken, welcome }` + session cookie | `400 VALIDATION_ERROR`, `401 INVALID_CREDENTIALS`, `429 RATE_LIMITED` | LoginPage |
| `POST /auth/logout` | Session | Không body | `204`; revoke session và expire cookie | `401 UNAUTHENTICATED` | App shell / logout |
| `GET /auth/me` | Session | — | `200` `{ user: { id, displayName, email, createdAt } }` | `401 UNAUTHENTICATED` | Layout, Settings |

`passwordHash` is never returned/logged; passwords use Argon2id. Registration does not implicitly sign in. JWT lifetime currently follows the configured 7-day session lifetime; production key rotation policy remains OPEN QUESTION.

Register/login validation phải cùng chuẩn email/password đã chốt; password hash ở server. Không có change-password hoặc email-verification endpoint trong scope đã xác nhận.

### Generation và usage

| Method / endpoint | Auth | Request | Response | Lỗi chính | Consumer |
|---|---|---|---|---|---|
| `POST /generations` | Session + quota/rate limit | Header `Idempotency-Key`; body `{ "prompt": "Một thành phố xanh lúc bình minh" }` | `202` `{ generation: { id, status: "queued", createdAt }, usage: { remaining, resetsAt } }` | `400 INVALID_PROMPT`, `401`, `409 IDEMPOTENCY_KEY_REUSED`/`GENERATION_IN_PROGRESS`, `429 DAILY_LIMIT_REACHED`/`PROVIDER_QUOTA_EXCEEDED` | CreateImagePage |
| `GET /generations/:id` | Session + owner | — | `200` `{ generation: { id, prompt, status, createdAt, startedAt, completedAt, error: safeError|null, image: savedImageSummary|null } }` | `401`, `404`, `409 RESULT_UNCERTAIN` nếu cần biểu đạt qua status thì ưu tiên `200` với `needs_review` | Create status/result, History detail |
| `GET /generations` | Session | `?cursor=&limit=`; filter status/date chỉ sau khi được chốt | `200` `{ items: [...], nextCursor }`; mọi status gồm queued/processing/saving/succeeded/failed/needs_review | `400 INVALID_CURSOR`, `401` | HistoryPage |
| `GET /usage/me` | Session | — | `200` `{ used, remaining, limit, resetsAt, activeGenerationId }` với nguồn chính sách server | `401` | Create panel, Settings, Dashboard |

Generation chỉ nhận prompt. Client không gửi `userId`, provider/model/steps/count/dimensions. `Idempotency-Key` cùng user/key/body trả cùng generation; cùng key nhưng payload khác là `409`. Timeout/mất kết nối phía client phải tra cứu trạng thái/idempotency hiện có, không tạo generation thứ hai tự động. Polling kết thúc ở terminal state và dừng khi không còn màn hình cần theo dõi.

Acceptance must atomically coordinate idempotency resolution, daily quota reservation and one-active-generation-per-user before accepting a new job. Same key/same fingerprint returns the existing job without a second quota reservation; same key/different fingerprint is `409`. Do not call Gemini if auth, quota or active-job checks fail. Provider timeout/uncertain outcome becomes `needs_review`; no blind retry. Reset date uses UTC per PRD; actual per-user/app quota values remain OPEN QUESTION/configuration. A successful state requires both durable file and image metadata.

### Library, detail, management và download

| Method / endpoint | Auth | Request | Response | Lỗi chính | Consumer |
|---|---|---|---|---|---|
| `GET /images` | Session + owner scope | `?cursor=&limit=&favorite=true&search=` | `200` `{ items: [{ id, title, thumbnailUrl, createdAt, width, height, format }], nextCursor }`; chỉ ảnh đã lưu, chưa xóa | `400 INVALID_CURSOR`, `401` | LibraryPage |
| `GET /images/:id` | Session + owner | — | `200` `{ image: { id, title, prompt, createdAt, storage metadata, generation: { id, model, status } } }` | `401`, `404` | ImageDetailPage |
| `GET /images/:id/content` | Session + owner | — | `200` private inline image stream; validated MIME and `nosniff` | `401`, `404`, `409 FILE_NOT_READY`, `503 STORAGE_UNAVAILABLE` | Library/detail image rendering |
| `PATCH /images/:id` | Session + owner + CSRF | `{ "title": "Tên mới" }`, `{ "isFavorite": true }` hoặc cả hai | `200` `{ image: ... }` | `400 VALIDATION_ERROR`, `401`, `404` | Detail / Library rename |
| `DELETE /images/:id` | Session + owner | — | `202` `{ deletion: { status: "pending" } }`; ảnh bị ẩn khỏi library ngay, xóa vật lý có thể còn pending | `401`, `404` | Detail / Library delete |
| `GET /images/:id/download` | Session + owner | — | `200` file stream với MIME, `Content-Disposition: attachment`, `Content-Length` chính xác | `401`, `404`, `409 FILE_NOT_READY`, `503 STORAGE_UNAVAILABLE` | Detail / Library |

GET /images hỗ trợ `search` (tối đa 120 ký tự, tìm trong tên hoặc mô tả gốc của ảnh đã lưu, bỏ dấu và không phân biệt hoa thường). Thư viện lọc ảnh yêu thích qua `favorite=true` trước khi phân trang. DTO thư viện và chi tiết trả `isFavorite`. PATCH cần ít nhất một trường hợp lệ; `isFavorite: false` bỏ yêu thích. Private image bytes and downloads are streamed from API only after ownership check; no public static directory, public URL, signed URL, storage credential, or client-selected path. `GET /images/:id/content` formalizes private inline delivery required by Library and Detail. A hard delete only follows successful or reconciled file cleanup; history remains.

### Gemini provider and Cloudinary storage boundary

- Server only uses official Google Gen AI JavaScript SDK (`@google/genai`); provider key remains server environment (`GEMINI_API_KEY`) and model is selected by `GEMINI_IMAGE_MODEL`. One prompt produces one image. No frontend provider call and no user-provided model/settings.
- Google documentation currently demonstrates JavaScript image output using `@google/genai`; its model reference marks `gemini-3-pro-image` as supporting image generation. This verifies that a Gemini image-generation model exists, not that this project has access or that this exact model is selected. Keep `GEMINI_IMAGE_MODEL` unset/explicitly configured until access and terms are confirmed. No free tier, price, quota, output format or dimensions are assumed. Billing must not be enabled by this contract, and implementation must not issue a paid API call without separate authorization. Sources: [Gemini image generation](https://ai.google.dev/gemini-api/docs/image-generation), [Gemini 3 Pro image model capability](https://ai.google.dev/gemini-api/docs/models/gemini-3-pro-image).
- Save provider output to server temp storage, validate decoded bytes against configured size limit, allowed image MIME signatures, and readable dimensions; then move to opaque random filename under `IMAGE_STORAGE_DIR` (`backend/data/images` local default). DB stores a relative key only. Exact maximum bytes/dimensions remain OPEN QUESTION.
- Cloudinary credentials remain server-only. Upload to authenticated delivery with opaque public IDs and dynamic `asset_folder`; store Cloudinary identifiers in image metadata. The configured Cloudinary account must use dynamic folders before upload. Authenticated content/download delivery remains owner-scoped behind the application API.
- Provider failure cleans temporary files. Uncertain provider result is `needs_review`, never automatic re-generation. Metadata failure after file write is recoverable/reconciled without a second provider inference. Image deletion is soft-delete first, then retryable physical cleanup tracked in `storageDeletionStatus`.

## 3. P1 endpoints sau khi P0 ổn định

| Method / endpoint | Request/response đề xuất | Consumer |
|---|---|---|
| `PATCH /users/me` | Request `{ "displayName": "Tên mới" }`; response `200 { user: ... }`; whitelist field, không cho sửa email/password qua endpoint này | AccountSettingsPage |
| `PATCH /images/:id` favorite | `{ "isFavorite": true }` hoặc gộp với title theo whitelist; response ảnh đã cập nhật | Library / Detail |
| `GET /images` query | search, favorite=true, cursor, limit | Library |
| `GET /stats/me` | `200 { totals: { savedImages, acceptedToday }, jobsByDay: [...], jobsByStatus: [...], averageDurationMs }`; aggregation scope theo user | DashboardPage |

P1 không được chặn P0; dashboard/settings preview hiện tại không phải dữ liệu thật. Không thiết kế endpoint riêng cho `user_settings` đến khi có preference đã duyệt.

## 4. HTTP status và error mapping

| Status | Dùng cho |
|---:|---|
| `200` | Read/update thành công; generation state read |
| `201` | Tài khoản được tạo |
| `202` | Generation được nhận hoặc xóa file đang chờ xử lý |
| `204` | Logout thành công |
| `400` | Body/query/cursor không hợp lệ |
| `401` | Chưa xác thực hoặc credential không đúng (không phân biệt email có tồn tại) |
| `404` | Không tồn tại hoặc không thuộc user hiện tại |
| `409` | Idempotency key cùng payload khác, active generation conflict, trạng thái không cho phép thao tác |
| `413` | Request vượt giới hạn body nếu áp dụng |
| `429` | User/app quota hoặc rate limit; `Retry-After` khi biết thời điểm thử lại |
| `500` | Lỗi không dự kiến qua error handler tập trung, thông điệp an toàn |
| `503` | Storage/provider tạm không sẵn sàng nếu request đồng bộ bị ảnh hưởng; job async vẫn phản ánh status đã persist |

Các error code theo contract hiện có cần giữ nhất quán: `INVALID_PROMPT`, `UNAUTHENTICATED`, `NOT_FOUND`, `DAILY_LIMIT_REACHED`, `GENERATION_IN_PROGRESS`, `PROVIDER_QUOTA_EXCEEDED`, `GENERATION_FAILED`, `RESULT_UNCERTAIN`, `STORAGE_FAILED`. Chỉ thêm mã khi có consumer và ngữ nghĩa rõ.

## 5. Còn cần chốt trước implementation

- **CONFIRMED (01/11/2026):** `/api/v1`; HS256 JWT in HttpOnly cookie with MongoDB session revocation; FLUX/Cloudflare; Cloudinary authenticated storage; private API delivery; five collections; one prompt → one image and all PRD lifecycle/idempotency/quota/ownership/history invariants.
- **PROPOSAL:** exact-origin CORS, origin checks plus synchronizer CSRF token; production JWT signing-key rotation and key identifiers; `IMAGE_STORAGE_DIR` local default; `GET /images/:id/content`; default cursor limit 20/max 50.
- **OPEN QUESTION:** exact cookie/CORS/CSRF deployment details and JWT signing-key rotation; quota values, prompt/title constraints, file size/dimension ceiling; persistent production storage/backup and retention/purge policy.

## Ảnh đối chiếu cho mô hình 3D

`GET /images/:id/model/input-preview` yêu cầu phiên đăng nhập và chủ sở hữu ảnh.
Trả WebP riêng tư của ảnh đã qua bước tiền xử lý TRELLIS, dùng để đối chiếu
với ảnh gốc và GLB. Trả `404` khi ảnh không thuộc tài khoản, đã xóa, hoặc
lần dựng chưa có ảnh xem trước. Đường dẫn chia sẻ AR chỉ phục vụ GLB.
Việc mở ảnh xem trước đọc file đã lưu và không gọi GPU.
