> **Chốt01/11:** Cloudinary authenticated là storage MVP, không bắt buộc credential khi generation tắt và chưa cấu hình cloud. [Quyết định hiện hành](../technical-baseline/09-CLOUDINARY-DECISION.md) thay các lựa chọn provider cũ bên dưới.

> **Implementation30/10:** Endpoint/DTO/cookie/schema thực thi mới được ghi tại [08-IMPLEMENTATION-STATUS](../technical-baseline/08-IMPLEMENTATION-STATUS.md). Đọc08 trước các proposal/lịch sử bên dưới.

> **Cập nhật 30/10/2026:** Đọc [baseline kỹ thuật mới](../technical-baseline/README.md) trước. Các lựa chọn Gemini/local làm storage cuối trong nội dung bên dưới là lịch sử và đã được thay bởi hướng FLUX/cloud. API/schema tương thích vẫn được giữ; Azure Blob private đã chốt, có adapter/migration để đổi Cloudinary theo baseline07. Không dùng đề xuất cũ để tự bật dịch vụ hoặc sửa code.

# Thiết kế MongoDB đề xuất

## Cuộc tạo ảnh — 10/12/2026 (CONFIRMED)

Chủ dự án cho phép mở trước nghiệm thu. Thêm collection thứ 6 `threads` (nay 6 collections: `users`, `sessions`, `generations`, `images`, `dailyUsage`, `threads`).

| Field `threads` | Type | Ràng buộc |
|---|---|---|
| `userId` | ObjectId | Bắt buộc, immutable; mọi truy vấn lọc theo user của session |
| `title` | string | Trim, 1–120; mặc định từ prompt đầu (≤60 code point) hoặc `<tên gốc> (nhánh)` khi tách |
| `createdAt` | Date | Timestamp tạo |
| `lastActivityAt` | Date | Cập nhật khi nhận job mới trong cuộc |
| `activeGenerationId` | ObjectId \| null | Khóa một job chưa xong/cuộc; chỉ accept đặt và chỉ worker (`releaseGenerationLocks`) gỡ cho đúng job đó |
| `forkedFrom` | `{ threadId, generationId, imageId }` \| null | Cả ba bắt buộc khi có |
| `seedImageId` | ObjectId \| null | Ảnh khởi đầu của cuộc tách |
| `hiddenAt` | Date \| null | Ẩn cuộc (DELETE); không đụng khóa, job, ảnh |

Index `threads_user_activity` `{ userId: 1, hiddenAt: 1, lastActivityAt: -1, _id: -1 }`.

Trường mới: `generations.threadId` (ObjectId \| null; null với job trước khi có cuộc), `generations.continuedFromImageId` (ảnh trước server dùng làm ảnh tham chiếu đầu), index `generations_user_thread` `{ userId: 1, threadId: 1, createdAt: -1, _id: -1 }`. `users.activeGenerationCount` (0–3) đếm job chưa xong; giảm cùng transaction khi khóa cuộc của job được gỡ. `users.activeGenerationId` cũ chỉ còn cho job trước khi có cuộc. Không chạy migration: dữ liệu cũ đọc như null/0.


## Avatar theo yêu cầu chủ dự án — 04/11/2026 (CONFIRMED)

`users.avatar` nullable, default null: storage descriptor (provider/accountAlias/
container/key/version/deliveryMode=private), revision32 hex do server sinh, bytes
của WebP chuẩn hóa. `users.avatarPendingDeletion` default[] giữ descriptor ảnh cũ
cùng atomic update để không mất dấu khi cleanup lỗi. Không lưu file/base64/URL ký.
DTO chỉ có backend avatarUrl. Không thêm collection/index hoặc chạy migration;
user cũ tương thích. Avatar không tính vào images/generations/quota tạo ảnh.
Xem contract chung về giới hạn, CAS/recovery và cleanup ở upload tiếp theo.

**Trạng thái:** thiết kế tài liệu, chưa tạo database/schema/model/index. Không có dữ liệu thật hoặc migration trong task này.

## 1. Nguyên tắc thiết kế

- MongoDB lưu tài khoản, generation job, metadata ảnh, phiên và bộ đếm quota. File nhị phân nằm trong storage; document chỉ giữ storage key và metadata cần truy vấn.
- Phân quyền bằng `userId` lấy từ phiên backend. Mọi truy vấn ảnh/job người dùng đều scope theo `userId`; ObjectId không thay thế authorization.
- `generations` là lịch sử của mọi lần yêu cầu; `images` chỉ có bản ghi kết quả đã lưu thành công và chưa bị ẩn. Generation thành công có thể còn trong history sau khi ảnh bị xóa.
- Đề xuất 5 collections: `users`, `sessions`, `generations`, `images`, `dailyUsage`. Không tạo `user_settings` riêng ở MVP: dữ liệu P1 đã biết chỉ là display name, có thể để trong `users`; chưa có preference settings đã xác nhận.
- **CONFIRMED (01/11/2026):** JWT HS256 trong HttpOnly cookie; `sessions` giữ hash JWT `jti` để logout/revoke có hiệu lực ngay. Không lưu JWT thô. Chi tiết `SameSite`, origins/CORS, CSRF, token lifetime và signing-key rotation phụ thuộc topology deploy và vẫn là OPEN QUESTION.
- **CONFIRMED:** image assets lưu trên Cloudinary bằng authenticated delivery; backend chỉ gọi provider với credential server-side. Ảnh chỉ được phục vụ qua endpoint có authentication và ownership check; không expose authenticated Cloudinary URL trực tiếp cho client.
- **CONFIRMED:** provider là Google AI Studio / Gemini API qua official Node.js SDK `@google/genai`; model lấy từ `GEMINI_IMAGE_MODEL`. Không gọi API trực tiếp từ frontend. Tên model triển khai cụ thể và khả năng/tier/quota của project phải được xác minh trước khi bật.

## 2. Collections

### 2.1 `users`

<a id="user-display-name-contract"></a>

**CONFIRMED — D2, 02/11/2026:** tên hiển thị có một field hiện hành duy nhất là `displayName`.
`name` trong [PRD mục9.1](../../PRD.md#91-collection) là tên trong bản đề xuất lịch sử,
không phải field thứ hai hoặc alias được API hỗ trợ.

| Vị trí | Tên hiện hành / ý nghĩa |
|---|---|
| PRD lịch sử: `users.name` | Cùng khái niệm tên hiển thị; đối chiếu sang `users.displayName` |
| MongoDB/Mongoose `users` | `displayName`: string bắt buộc, trim, dài1–80 ký tự |
| `POST /api/v1/auth/register` | Body dùng `displayName`; không gửi `name` |
| User DTO của register/login/me và cập nhật hồ sơ | `data.user.displayName` |
| `PATCH /api/v1/users/me` | Body `{displayName}`; whitelist, không nhận `name` |
| Frontend đăng ký và hồ sơ | Gửi/đọc `displayName`; biến form nội bộ `fullName` không phải field API |

Bằng chứng code: [user model](../../backend/src/models/user.model.ts),
[registrationSchema/userDto](../../backend/src/modules/auth/auth.ts),
[profile PATCH](../../backend/src/modules/product/routes.ts),
[UserProfile](../../frontend/src/services/api.ts),
[form đăng ký](../../frontend/src/pages/auth/RegisterPage.tsx) và
[trang hồ sơ](../../frontend/src/pages/settings/AccountSettingsPage.tsx).
Đây là đồng bộ thuật ngữ theo contract đã chốt tại Issue #17, không phải quyết định rename mới.
Task D2 không gọi database, rename field, thêm alias, chạy migration hoặc chuyển dữ liệu `name` cũ.
Nếu phát hiện DB cũ có `name`, cần kiểm kê và thống nhất task migration riêng trước khi đổi dữ liệu.

**Mục đích:** tài khoản, trạng thái tài khoản và thông tin quota/active job cần atomic update.

| Field | Type | Required | Default/constraint |
|---|---|---:|---|
| `_id` | ObjectId | Có | MongoDB generated |
| `displayName` | string | Có | CONFIRMED theo implementation hiện hành: trim; 1–80 ký tự |
| `email` | string | Có | Trim + lowercase; unique |
| `passwordHash` | string | Có | Hash do thư viện uy tín tạo; không trả/log |
| `status` | string enum | Có | `active` mặc định; `disabled` |
| `activeGenerationId` | ObjectId \| null | Có | `null`; tối đa một job hoạt động/user theo PRD |
| `welcomePending` | boolean | Không | Tài khoản đăng ký mới được đặt `true`, chuyển thành `false` sau lần đăng nhập thành công đầu tiên. Bản ghi cũ thiếu trường được xem như đã hoàn tất. |
| `lastGenerationAt` | Date \| null | Có | `null`; phục vụ khoảng cách nhận job |
| `createdAt`, `updatedAt` | Date | Có | Tự quản lý timestamps |

**Index:** unique `{ email: 1 }`; index `{ status: 1 }` chỉ khi vận hành cần lọc tài khoản. Không lưu quota cá nhân cố định trong document nếu policy cần thay đổi theo cấu hình.

**Validation:** email canonicalized trước khi insert; unique index là bảo vệ cuối cùng trước race; mật khẩu plaintext không được persist; displayName được whitelist update; `activeGenerationId` tham chiếu generation của cùng user.

**Document mẫu (giá trị minh họa):**

```json
{
  "_id": "671000000000000000000001",
  "displayName": "Linh Nguyễn",
  "email": "linh@example.test",
  "passwordHash": "<password-hash-redacted>",
  "status": "active",
  "activeGenerationId": null,
  "lastGenerationAt": null,
  "createdAt": "2026-10-29T03:00:00.000Z",
  "updatedAt": "2026-10-29T03:00:00.000Z"
}
```

### 2.2 `sessions`

**Mục đích:** trạng thái server-side cho JWT-authenticated sessions, gồm revocation/logout immediacy, CSRF binding và expiry cleanup.

| Field | Type | Required | Default/constraint |
|---|---|---:|---|
| `_id` | ObjectId | Có | MongoDB generated |
| `userId` | ObjectId | Có | Ref `users._id` |
| `tokenHash` | string | Có | SHA-256 hash của JWT `jti`; JWT chỉ nằm trong HttpOnly cookie client |
| `createdAt` | Date | Có | Thời điểm tạo |
| `expiresAt` | Date | Có | TTL expiration |
| `lastSeenAt` | Date | Có | Cập nhật có throttle |

**Indexes:** unique `{ tokenHash: 1 }`; `{ userId: 1, expiresAt: 1 }`; TTL `{ expiresAt: 1 }` với `expireAfterSeconds: 0`. TTL cleanup không thay thế kiểm tra `expiresAt` trên mỗi request.

**Validation/bảo mật:** JWT ký HS256 bằng `JWT_SECRET` server-only tối thiểu 32 bytes; claims gồm `iss`, `aud`, `sub`, `jti`, `iat`, `exp`; chỉ chấp nhận HS256 với issuer/audience cố định. Hash `jti` bằng SHA-256 trong DB; kiểm tra chữ ký/claims, session còn hiệu lực và user active trên mỗi request. Cookie `HttpOnly`, `Secure` trên HTTPS, `SameSite=Lax`; logout revoke DB session và expire cookie. Dùng origin allowlist, credentialed CORS và synchronizer CSRF token (`X-CSRF-Token`) cho unsafe methods.

**Document mẫu:**

```json
{
  "_id": "671000000000000000000002",
  "userId": "671000000000000000000001",
  "tokenHash": "<sha256-of-jwt-jti>",
  "createdAt": "2026-10-29T03:10:00.000Z",
  "expiresAt": "2026-11-05T03:10:00.000Z",
  "lastSeenAt": "2026-10-29T03:10:00.000Z"
}
```

### 2.3 `generations`

**Mục đích:** source of truth cho request/job, lifecycle, idempotency, quota reservation, lease/checkpoint và lịch sử kể cả failed/needs_review.

| Field | Type | Required | Default/enum |
|---|---|---:|---|
| `_id` | ObjectId | Có | ID job trả cho client |
| `userId` | ObjectId | Có | Ref user; immutable |
| `requestKey` | string | Có | `Idempotency-Key`; scoped unique theo user |
| `requestFingerprint` | string | Có | Hash canonical validated input; phát hiện dùng lại key với body khác |
| `originalPrompt` | string | Có | Prompt người dùng sau trim biên; giữ nội dung/dấu/ý phủ định |
| `submittedPrompt` | string | Có | Prompt thực sự gửi provider; bằng original nếu không có xử lý được duyệt |
| `referenceImage` / `referenceImages` | object / array | Có | `referenceImage` giữ dữ liệu cũ một ảnh; job mới ghi tối đa4 metadata `{sha256,width,height,format}` trong `referenceImages`; binary chỉ ở checkpoint tạm và được xóa sau inference |
| `provider`, `model` | string | Có | Snapshot server-side đã dùng; không lấy từ client |
| `settings` | object | Có | Tham số đã kiểm chứng, ví dụ `steps`; snapshot không nhận tùy ý từ body |
| `status` | string enum | Có | `queued` mặc định; `processing`, `saving`, `succeeded`, `failed`, `needs_review` |
| `imageId` | ObjectId \| null | Có | `null` đến khi metadata ảnh được persist |
| `lease` | object \| null | Có | `owner`, `expiresAt`, `heartbeatAt`, nếu worker claim job |
| `checkpoint` | object \| null | Có | Bước lưu/provider đã xác nhận và tham chiếu file tạm an toàn; không chứa Base64 lớn |
| `error` | object \| null | Có | `{ code, safeMessage, stage, occurredAt }`; không lưu/return stack hoặc secret |
| `quotaReservation` | object | Có | `{ dateKey, userReserved, appReserved, releasedAt }` để đối soát atomic reservation |
| `createdAt` | Date | Có | Thời điểm nhận job |
| `startedAt`, `completedAt` | Date \| null | Có | Thời điểm worker bắt đầu/kết thúc |
| `durationMs` | number \| null | Có | Thời gian được đo server-side |

**Indexes:** unique `{ userId: 1, requestKey: 1 }`; history `{ userId: 1, createdAt: -1, _id: -1 }`; worker scan `{ status: 1, createdAt: 1 }`; lease recovery có thể cần `{ status: 1, "lease.expiresAt": 1 }` sau khi kiểm chứng truy vấn.

**Validation/invariants:** chỉ backend thay đổi state theo transition cho phép; prompt có nội dung và nằm trong giới hạn provider đã xác minh; tối đa4 ảnh tham chiếu/job và đúng một ảnh đầu ra/job; request trùng cùng fingerprint trả cùng job, cùng key khác fingerprint trả conflict; timeout provider không tự tạo job mới; `succeeded` chỉ khi file và image metadata đã lưu; lease/checkpoint có TTL/quy tắc khôi phục rõ.

**Document mẫu:**

```json
{
  "_id": "671000000000000000000010",
  "userId": "671000000000000000000001",
  "requestKey": "d22f8c2b-2d7c-4ddd-b934-4e3942180310",
  "requestFingerprint": "<sha256>",
  "originalPrompt": "Một thành phố xanh lúc bình minh",
  "submittedPrompt": "Một thành phố xanh lúc bình minh",
  "provider": "<server-configured-provider>",
  "model": "<server-configured-model>",
  "settings": { "steps": 4 },
  "status": "succeeded",
  "imageId": "671000000000000000000020",
  "lease": null,
  "checkpoint": { "stage": "metadata_saved", "storageKey": "<opaque-key>" },
  "error": null,
  "quotaReservation": { "dateKey": "2026-10-29", "userReserved": true, "appReserved": true, "releasedAt": null },
  "createdAt": "2026-10-29T03:12:00.000Z",
  "startedAt": "2026-10-29T03:12:02.000Z",
  "completedAt": "2026-10-29T03:12:10.000Z",
  "durationMs": 8000
}
```

### 2.4 `images`

**Mục đích:** thư viện chỉ gồm ảnh có file và metadata đã lưu; metadata có thể mở lại mà không gọi AI.

| Field | Type | Required | Default/constraint |
|---|---|---:|---|
| `_id` | ObjectId | Có | Public resource id; không phải quyền truy cập |
| `userId` | ObjectId | Có | Ref user; immutable |
| `generationId` | ObjectId | Có | Ref generation duy nhất tạo ra ảnh |
| `title` | string | Có | Backend tạo mặc định từ prompt hoặc tên generic; giới hạn/rename rule cần chốt |
| `storage` | object | Có | `{ provider, key, version?, deliveryMode }`; không nhận URL client tùy ý |
| `width`, `height` | number | Có | Số nguyên dương từ metadata file/provider thực tế |
| `format` | string enum | Có | Định dạng thực tế như `png`, `jpeg`, `webp` sau allowlist |
| `bytes` | number | Có | Số byte thực tế, dương và có giới hạn |
| `isFavorite` | boolean | Có | `false`; chỉ expose API ở P1 |
| `deletedAt` | Date \| null | Có | `null`; soft-delete để giữ liên kết history |
| `storageDeletionStatus` | string enum | Có | `not_requested`, `pending`, `deleted`, `failed`; track retry dọn file |
| `createdAt`, `updatedAt` | Date | Có | Timestamps |

**Indexes:** unique `{ generationId: 1 }` (đúng invariant một ảnh/job); library `{ userId: 1, deletedAt: 1, createdAt: -1, _id: -1 }`; P1 favorites/filter có thể dùng `{ userId: 1, deletedAt: 1, isFavorite: 1, createdAt: -1 }` nếu `explain` xác nhận lợi ích.

**Validation/invariants:** bản ghi chỉ insert/upsert trong bước `saving`; owner phải khớp generation owner; mọi read/modify/download filter cả `_id` và `userId`; soft-delete loại ảnh khỏi library nhưng không xóa generation; không trả storage credential/private origin ra client. Public URL của storage là OPEN QUESTION về privacy; ưu tiên proxy/authenticated delivery nếu yêu cầu cần riêng tư.

**Document mẫu:**

```json
{
  "_id": "671000000000000000000020",
  "userId": "671000000000000000000001",
  "generationId": "671000000000000000000010",
  "title": "Thành phố lúc bình minh",
  "storage": { "provider": "<configured-storage>", "key": "<opaque-key>", "deliveryMode": "server-proxy" },
  "width": 1024,
  "height": 1024,
  "format": "png",
  "bytes": 842100,
  "isFavorite": false,
  "deletedAt": null,
  "storageDeletionStatus": "not_requested",
  "createdAt": "2026-10-29T03:12:10.000Z",
  "updatedAt": "2026-10-29T03:12:10.000Z"
}
```

### 2.5 `dailyUsage`

**Mục đích:** reservation/counter atomic theo ngày cho hạn mức user và toàn ứng dụng. Giá trị quota là server configuration, chưa phải confirmed limit.

| Field | Type | Required | Default/constraint |
|---|---|---:|---|
| `_id` | ObjectId | Có | MongoDB generated |
| `scopeType` | string enum | Có | `user` hoặc `application` |
| `scopeId` | string | Có | User ObjectId dạng chuỗi hoặc hằng app scope |
| `dateKey` | string | Có | Ngày theo timezone policy đã chốt, format `YYYY-MM-DD` |
| `reservedRequests` | number | Có | `0`; integer không âm; đếm request được nhận theo policy |
| `updatedAt` | Date | Có | Timestamp |

**Index:** unique `{ scopeType: 1, scopeId: 1, dateKey: 1 }`.

**Validation:** reserve bằng conditional atomic update/transaction phù hợp cấu hình MongoDB; không cho vượt quota do đồng thời; cùng Idempotency-Key không tăng bộ đếm lần hai. Một job mới chỉ được nhận khi user chưa có active generation; claim phải phối hợp an toàn với `users.activeGenerationId`. Quota date key theo ngày UTC theo PRD (reset 00:00 UTC / 07:00 giờ Việt Nam); limit per-user/application vẫn là server configuration và giá trị cuối cùng OPEN QUESTION. Nếu chắc chắn chưa gửi request tới provider thì được release lượt đúng một lần; sau khi đã gửi provider, giữ lượt dù job lỗi hoặc kết quả không rõ. Mọi reservation/release idempotent; không tính lại lần gửi provider khi kết quả không rõ.

**Document mẫu:**

```json
{
  "_id": "671000000000000000000030",
  "scopeType": "user",
  "scopeId": "671000000000000000000001",
  "dateKey": "2026-10-29",
  "reservedRequests": 2,
  "updatedAt": "2026-10-29T03:12:00.000Z"
}
```

## 3. Quan hệ và truy vấn thường gặp

```text
users 1 ── N sessions
users 1 ── N generations
users 1 ── N images
generations 1 ── 0..1 images (unique images.generationId)
users 1 ── N dailyUsage (mỗi ngày một document cho scope user)
```

- History: `generations.find({ userId }).sort({ createdAt: -1, _id: -1 })`; gồm cả failed/needs_review và vẫn tồn tại sau khi xóa ảnh.
- Library: `images.find({ userId, deletedAt: null })`; chỉ ảnh đã lưu, stable sort/pagination.
- Detail/download: lookup có đồng thời `_id` và `userId`; không tìm theo id đơn lẻ rồi mới dựa frontend.
- Generation result: generation giữ `imageId`; image giữ `generationId`, do đó có thể xác định ảnh bị xóa mà vẫn hiển thị lịch sử job.
- Dashboard P1: aggregation luôn match `userId` trước group; thống kê job và ảnh là metric khác nhau.

## 4. Quyết định chưa chốt

**CONFIRMED (01/11/2026):** JWT HS256 trong HttpOnly cookie với MongoDB `sessions` revocation; Cloudinary authenticated image storage; prefix `/api/v1`; 5 collections hiện tại; không tạo `user_settings`.

**PROPOSAL:** cookie `SameSite=Lax`, Secure ở production HTTPS; origin allowlist + CSRF synchronizer token/header cho unsafe methods; private content/download proxy qua API.

**OPEN QUESTION:** deployment origin/topology và chính sách CORS/CSRF chi tiết; JWT/session lifetime và signing-key rotation; mức quota; prompt/title limits; max file size; policy retention/purge file; production hosting có filesystem bền vững và backup hay không.

### 5. Cloudinary image storage design

- **Folder:** use the Cloudinary dynamic-folder parameter `asset_folder` with `ai-image-studio/users/{session-derived MongoDB user _id}/{generated|uploads|avatars}`. Cloudinary's dynamic folder mode must be enabled in the configured account; do not create folders manually or assume folder path is part of `public_id` or delivery URL.
- **Identifiers:** generate opaque unique public IDs server-side; MongoDB stores `storage.provider`, `storage.key` (Cloudinary `public_id`), optional `storage.version`, and `storage.deliveryMode`. Do not store Base64/image binary or credentials in MongoDB.
- **Validation:** validate decoded size and PNG/JPEG/WebP file signatures before upload. **CONFIRMED:** `MAX_IMAGE_UPLOAD_MB=10` by default, converted to 10 MiB (`10 * 1024 * 1024`) in backend code. The env validator accepts integer values from 1 to 95 MiB to remain under Cloudinary's documented 100 MB single-upload limit. Never trust client file names, MIME labels or folder paths.
- **Access:** upload as `type: authenticated`, use HTTPS, and keep delivery behind authenticated owner-scoped API routes. Do not return `secure_url` as an unrestricted public image URL. A later content/download adapter must use the approved private delivery mechanism after verifying image ownership.
- **Failure:** treat upload timeouts as uncertain; do not blindly retry. Persist image metadata only after validating a completed provider response, and mark generation `succeeded` only after both Cloudinary upload and MongoDB metadata persistence. Keep cleanup/reconciliation idempotent if metadata persistence fails.
- **Deletion lifecycle:** soft-delete/hide the image from Library first while retaining generation history; call Cloudinary destroy only after backend ownership verification, using the stored Cloudinary public ID and authenticated delivery type. Retryable cleanup must preserve deletion status if provider cleanup fails.
