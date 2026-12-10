# Thiết kế: Tạo ảnh dạng hội thoại (cuộc tạo ảnh nối tiếp)

Ngày: 10/12/2026 · Trạng thái: chờ chủ dự án duyệt · Liên quan: issue #48 (phiên sáng tạo), #45

## 1. Ý định và lý do

Hiện tại, muốn xem lại ảnh đã tạo, người dùng phải rời `/app/create` sang `/app/history` (bảng + ngăn chi tiết).
Chủ dự án muốn trang tạo ảnh giống Claude chat: cột trái là danh sách **cuộc** (thread), mở một cuộc thấy
các cặp **prompt → ảnh kết quả** xếp nối nhau, kéo lên để xem các lần tạo cũ ngay tại chỗ.

Trong một cuộc, prompt sau **luôn tự động sửa tiếp từ ảnh thành công gần nhất** (dùng ảnh đó làm ảnh tham chiếu),
để cảm giác như đang trò chuyện sửa ảnh. Muốn bắt đầu lại từ chữ thì mở **cuộc mới**.

**CONFIRMED (chủ dự án, 10/12/2026):** cho phép làm ngay, dù `AGENTS.md` xếp cải tiến sau đề tài vào nhóm hoãn
và PRD chốt 5 collection. Báo cáo cuối phải ghi rõ quyết định này.

## 2. Mục tiêu, không làm, phản mục tiêu

**Mục tiêu**
- `/app/create` thành giao diện hội thoại: danh sách cuộc + luồng tin + ô nhập cố định ở đáy.
- Xem lịch sử prompt và ảnh tương ứng trong cuộc, cuộn lên tải dần (cursor pagination).
- Nối tiếp tự động bằng ảnh trước, do backend chọn và kiểm tra quyền sở hữu.
- Đổi tên, ẩn cuộc; link trực tiếp tới một cuộc.
- Nhiều cuộc gửi tạo ảnh song song (mỗi cuộc một job chưa xong, mỗi user tối đa 3) và **backend xử lý song song** (mặc định 3 job cùng lúc).
- Tách cuộc: từ một ảnh bất kỳ, mở cuộc mới bắt đầu từ ảnh đó; cuộc gốc giữ nguyên.

**Không làm**
- Không gom job cũ (chưa có cuộc) vào cuộc nào, không chạy migration dữ liệu.
- Không có nút bỏ/chọn ảnh nối tiếp, không rẽ nhánh **trong cùng cuộc** (chủ dự án chọn "luôn tự động"). Rẽ nhánh chỉ bằng tách cuộc.
- Cuộc tách ra không sao chép lịch sử của cuộc gốc (chủ dự án chọn "chỉ từ ảnh chọn").
- Không cho model "nhớ" ngữ cảnh chữ của các prompt trước; chỉ ảnh trước được truyền.
- Không bỏ trang Lịch sử hay Thư viện.
- Không thêm dependency, không đổi provider, không bật dịch prompt ở production.

**Phản mục tiêu (dù chạy được vẫn là thất bại)**
- Gửi lại cùng `Idempotency-Key` tạo job thứ hai hoặc trừ lượt hai lần.
- Hai job chưa xong trong cùng một cuộc, khiến ảnh nối tiếp bị chọn sai.
- Một user mở nhiều cuộc để tiêu hết quota chung của app trong chốc lát.
- Người dùng nối tiếp được từ ảnh hay cuộc của người khác.
- Frontend tự quyết định ảnh nối tiếp, quota hoặc trạng thái thành công.
- Báo thành công khi ảnh chưa lưu xong; mất job lỗi khỏi lịch sử.

## 3. Ràng buộc từ dự án

- Luồng trạng thái giữ nguyên: `queued → processing → saving → succeeded | failed | needs_review`. Không retry inference.
- Quota user/app/ngày UTC: giữ nguyên. Khóa "mỗi user một job" và cooldown 15 giây **được thay** theo 5.3 (chủ dự án yêu cầu
  nhiều cuộc tạo song song và backend gọi song song, 10/12/2026). Worker concurrency 1 cũng được thay bằng N (mặc định 3).
- Ảnh tham chiếu: tối đa 4, chuẩn hóa ≤511px PNG, lưu checkpoint private trên đĩa và xóa sau khi output được checkpoint
  ([reference-image.ts](../../../backend/src/modules/generations/reference-image.ts), `GenerationService.accept`).
- Có ảnh tham chiếu → model `@cf/black-forest-labs/flux-2-klein-4b`; không có → FLUX.1 Schnell.
- Ảnh output nằm trên Cloudinary authenticated; backend đọc qua `ImageStorage.openRead` theo descriptor của từng ảnh.
- Mọi API private yêu cầu JWT cookie + session đang hoạt động; mutation yêu cầu Origin + `X-CSRF-Token`.
- Tính năng tạo ảnh đã yêu cầu MongoDB replica set, nên dùng transaction được.
- UI theo `writing-block.md` / Midnight Aurora và `docs/design-system/*`; không thêm control giả; xử lý đủ trạng thái
  loading, empty, error, queued, processing, saving, failed, needs_review; responsive, dùng được bằng bàn phím.

## 4. Các cách đã cân nhắc

| Cách | Mô tả | Đánh đổi |
|---|---|---|
| **1. Collection `threads` + `threadId` trên `generations`** (đã chọn) | `threads` giữ chủ cuộc, tên, trạng thái ẩn, thời điểm hoạt động, job đang chạy. Job vẫn là nguồn sự thật. | Database thành 6 collection. Danh sách, đổi tên, ẩn, khóa cuộc là truy vấn đơn giản có index. |
| 2. Chỉ thêm `threadId` vào `generations` | Cuộc là khái niệm ảo, gom từ job. | Giữ 5 collection, nhưng danh sách phải aggregate mỗi lần; tên và trạng thái ẩn không có chỗ lưu gọn. |
| 3. Một document cuộc chứa mảng tin nhắn | Lưu cả hội thoại trong một document. | Loại: trùng dữ liệu với `generations`, phá idempotency/checkpoint/quota đã kiểm thử, document phình không giới hạn. |

**Chủ dự án chọn cách 1.**

## 5. Thiết kế đã chốt

### 5.1 Dữ liệu

**Collection mới `threads`**

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `userId` | ObjectId, bắt buộc, immutable | chủ cuộc |
| `title` | string 1–120, trim | đặt **một lần** lúc tạo cuộc từ ~60 ký tự đầu của prompt đầu tiên; cuộc tách: `<tên cuộc gốc> (nhánh)`. Sau đó chỉ đổi khi người dùng đổi tên |
| `createdAt` | Date | timestamps |
| `lastActivityAt` | Date | cập nhật khi nhận job mới trong cuộc; dùng sắp danh sách |
| `activeGenerationId` | ObjectId \| null | job chưa kết thúc của cuộc; **khóa theo cuộc** (xem 5.3) |
| `forkedFrom` | `{ threadId, generationId, imageId }` \| null | chỉ có ở cuộc tách ra; điểm bắt đầu |
| `seedImageId` | ObjectId \| null | ảnh khởi đầu của cuộc tách; dùng nối tiếp khi cuộc chưa có ảnh thành công nào |
| `hiddenAt` | Date \| null | "xóa cuộc" = ẩn vĩnh viễn, không có khôi phục trong phạm vi này |

Index: `{ userId: 1, hiddenAt: 1, lastActivityAt: -1, _id: -1 }` cho danh sách.

**Thêm vào `generations`** (tùy chọn, job cũ không có)
- `threadId: ObjectId | null` (mặc định null).
- `continuedFromImageId: ObjectId | null` — ảnh được dùng để nối tiếp, ghi lại để truy vết và hiển thị.
- Index: `{ userId: 1, threadId: 1, createdAt: -1, _id: -1 }` cho luồng tin của cuộc.

**Thêm vào `users`**: `activeGenerationCount: number` (mặc định 0, 0–3) thay vai trò khóa của `activeGenerationId`.
Trường `activeGenerationId` cũ thôi dùng làm khóa. Khi worker recovery khởi động, đặt lại `activeGenerationCount` và
`threads.activeGenerationId` từ các job chưa kết thúc thực tế, để job đang chạy lúc nâng cấp không làm kẹt khóa.

Cập nhật `docs/backend/database-design.md` và các chỗ ghi "5 collections".

### 5.2 Chọn ảnh nối tiếp (backend)

Khi nhận prompt mới trong cuộc đã có:
1. Tìm job **mới nhất** trong cuộc có `status = succeeded` và `imageId` trỏ tới ảnh **cùng user, `deletedAt = null`**.
2. Có → đọc ảnh đó qua `openRead`, chuẩn hóa bằng cùng đường `normalizeReferenceImage` (≤511px PNG), ghi vào checkpoint
   tham chiếu như ảnh upload, đặt `continuedFromImageId`. Ảnh nối tiếp chiếm vị trí đầu; ảnh người dùng tự đính kèm
   tối đa 3, tổng ≤4.
3. Không còn ảnh nào thỏa bước 1 nhưng cuộc có `seedImageId` (cuộc tách) và ảnh đó cùng user, chưa xóa → dùng ảnh seed.
4. Không còn ảnh nào (cuộc mới, mọi lần trước lỗi, hoặc mọi ảnh đã bị xóa) → tạo bình thường
   (từ chữ, hoặc chỉ ảnh tự đính kèm). Nếu chỉ ảnh mới nhất bị xóa thì **lùi về ảnh thành công còn lại gần nhất** (bước 1).
5. Không đọc được ảnh từ Cloudinary → **không nhận job**, trả lỗi an toàn (`CONTINUATION_IMAGE_UNAVAILABLE`, 503),
   không giữ chỗ quota. Người dùng thử lại hoặc mở cuộc mới.

Giới hạn ảnh tự đính kèm: nếu server tìm được ảnh nối tiếp mà người dùng đính kèm 4 ảnh → 400 `INVALID_REFERENCE_IMAGE`
("Cuộc này đã dùng ảnh trước làm tham chiếu; chỉ đính kèm thêm tối đa 3 ảnh"), không nhận job. Không tìm được thì nhận đủ 4.
Frontend giới hạn 3 ảnh khi luồng đang hiện ít nhất một ảnh thành công chưa xóa; nhãn model lấy từ job DTO sau khi nhận,
không tự đoán.

Ảnh nối tiếp được chọn và chụp lại **lúc nhận job**, nên xóa ảnh sau đó không ảnh hưởng job đang chạy.

### 5.3 Song song, khóa và idempotency

Trong transaction nhận job, theo thứ tự:
1. **Cooldown theo user giảm còn 3 giây** (chống bấm liên tục), dùng `users.lastGenerationAt` như hiện nay → 409 `GENERATION_IN_PROGRESS`
   ("Bạn đang gửi quá nhanh").
2. **Khóa theo cuộc**: cập nhật có điều kiện `threads.activeGenerationId = null` → gán id job, cập nhật `lastActivityAt`.
   Không được → 409 `THREAD_BUSY` ("Lần tạo trước trong cuộc này chưa xong").
3. **Giới hạn theo user**: `$inc` có điều kiện `users.activeGenerationCount < 3`. Không được → 409 `TOO_MANY_ACTIVE_GENERATIONS`
   ("Bạn đang có 3 lần tạo chưa xong").
4. Giữ chỗ quota như hiện nay.

Khi job vào trạng thái kết thúc (`succeeded`, `failed`, `needs_review`), ở mọi chỗ hiện đang giải phóng `users.activeGenerationId`
(kết thúc, recovery/lease): cập nhật `threads.activeGenerationId = null` **có điều kiện bằng đúng id job**; chỉ khi cập nhật đó
thành công mới `$inc: -1` `activeGenerationCount`, để không giảm hai lần.

**Worker song song** (CONFIRMED 10/12/2026: chủ dự án muốn ảnh A và B ở hai cuộc chạy cùng lúc):
- Biến môi trường `GENERATION_WORKER_CONCURRENCY` (số nguyên 1–4, mặc định 3), kiểm tra trong `validateEnv`, ghi vào `.env.example`.
- Worker giữ tối đa N job đang xử lý trong cùng tiến trình. Mỗi chỗ rảnh nhận job `queued` cũ nhất bằng cập nhật có điều kiện
  (như hiện nay) nên hai chỗ không nhận trùng một job. Mỗi job giữ lease và heartbeat riêng; vẫn gọi provider đúng một lần, không retry.
- Phục hồi job kẹt (lease hết hạn) và dọn dẹp chạy ở một vòng riêng, không song song với chính nó.
- `stop()` chờ mọi job đang xử lý kết thúc hoặc tới checkpoint như hiện nay.
- Hơn N job thì job dư ở `queued`, hiện "Đang chờ" trong luồng tin.
- Cần đo RAM khi deploy trên VM 1 GB; thiếu thì giảm biến xuống 2.

Idempotency:
- Gửi lại cùng `Idempotency-Key`: trả job cũ như hiện nay, **không** chọn lại ảnh nối tiếp. `threadId` (hoặc "cuộc mới") thuộc
  fingerprint; cùng key khác cuộc → 409 `IDEMPOTENCY_CONFLICT`. Phép so sánh hash ảnh khi replay chỉ xét ảnh người dùng đính kèm,
  không xét ảnh nối tiếp do server chọn.
- Cuộc mới: tạo `threads` và job trong cùng transaction; replay cùng key trả lại đúng job và cuộc đã tạo, không tạo cuộc thứ hai.

### 5.3b Tách cuộc

- `POST /threads/:id/fork` với `{ generationId }`: cuộc `:id` phải thuộc user và chưa ẩn; job phải thuộc cuộc đó, `succeeded`,
  ảnh chưa xóa.
- Tạo cuộc mới: `forkedFrom`, `seedImageId = imageId`, tên `<tên gốc> (nhánh)` (cắt ≤120), `lastActivityAt = now`. Không tạo job,
  không trừ lượt, không gọi provider, không đọc Cloudinary. Trả 201 với thread DTO.
- Bấm hai lần tạo hai cuộc nhánh: chấp nhận được vì không tốn quota; nút bị khóa trong lúc chờ phản hồi.
- Prompt đầu tiên trong cuộc tách nối tiếp từ ảnh seed theo 5.2 bước 3.

### 5.4 API (dưới `/api/v1`, cùng quy tắc auth/CSRF/ownership)

| Method | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/threads?cursor=&limit=` | Cuộc chưa ẩn của tôi, mới hoạt động lên đầu. Mỗi mục: `id, title, lastActivityAt, createdAt, activeGenerationId` (string hoặc null), `forkedFrom` (`{ threadId, title? }` hoặc null; `title` bỏ trống nếu cuộc gốc đã ẩn), `seedImageId` và ảnh đại diện nhỏ nếu có |
| GET | `/threads/:id` | Thông tin một cuộc. Cuộc đã ẩn hoặc của người khác → 404 |
| GET | `/threads/:id/generations?cursor=&limit=` | Luồng tin, mới nhất trước (frontend đảo để hiển thị); job DTO như `/generations`, thêm `continuedFromImageId`, `imageDeleted` |
| POST | `/threads/:id/fork` | `{ generationId }` → 201, cuộc mới bắt đầu từ ảnh của job đó (5.3b) |
| PATCH | `/threads/:id` | `{ title }` (1–120), đổi tên cuộc |
| DELETE | `/threads/:id` | Ẩn cuộc (204). Job/ảnh giữ nguyên ở Lịch sử, Thư viện. Ẩn được cả khi có job đang chạy; job vẫn chạy và giải phóng khóa bình thường |
| POST | `/generations` | Thêm trường `threadId` (tùy chọn) ở JSON và multipart. Không có → tạo cuộc mới. Có → cuộc phải thuộc user và chưa ẩn. Response 202 thêm `threadId` |

`/threads/:id/generations` của cuộc đã ẩn → 404. Job DTO thêm `threadId`, trả null với job cũ **và** với job thuộc cuộc đã ẩn,
để trang Lịch sử chỉ hiện link "Mở trong cuộc" khi mở được. `GET /generations/:id` vẫn đọc được job của cuộc đã ẩn (để poll tiếp).
Cập nhật `docs/development/FRONTEND_BACKEND_CONTRACT.md` và `docs/backend/api-contract.md`.

### 5.5 Giao diện

```
┌─────────────────┬──────────────────────────────────────┐
│ + Cuộc mới      │  Mèo phi hành gia                ⋯   │
│ Hôm nay         │            "mèo mặc đồ phi hành gia" │
│ ▸ Mèo phi hành  │  ┌──────────┐                        │
│   Logo quán cà  │  │  [ảnh]   │ FLUX.1 · 16:9 · 4,2s   │
│ Hôm qua         │  └──────────┘ Tải · Mở chi tiết      │
│   Phố Hội Đêm   │            "thêm nền sao băng"       │
│ (cuộn tải thêm) │  ┌──────────┐ sửa tiếp từ ảnh trên   │
│                 │  │ đang tạo…│                        │
│                 │ ┌──────────────────────────────────┐ │
│                 │ │ Nhập mô tả…   [Phong cách][Tỷ lệ] ⏎│ │
└─────────────────┴──────────────────────────────────────┘
```

- Đường dẫn: `/app/create` = cuộc mới (chưa gửi thì chưa tạo gì); `/app/create/<threadId>` = cuộc cụ thể. Sau lần gửi
  đầu, đổi URL sang `/app/create/<threadId>` bằng `history.replaceState`. Giữ routing theo pathname, không thêm React Router.
- Mỗi ảnh thành công trong luồng có nút **"Tách cuộc từ ảnh này"** → gọi fork rồi mở cuộc mới.
- Cuộc tách mở ra: đầu luồng là ảnh seed kèm dòng "Tách từ cuộc <tên>" (link nếu cuộc gốc còn hiện), rồi đến các lần tạo của
  chính cuộc đó. Không hiện lịch sử cuộc gốc. Ảnh seed đã bị xóa thì hiện chỗ trống "Ảnh khởi đầu đã bị xóa".
- Danh sách cuộc nhóm Hôm nay / Hôm qua / 7 ngày trước / Cũ hơn theo giờ Việt Nam; menu ⋯ đổi tên, ẩn (có xác nhận).
- Luồng tin: prompt bên phải, ảnh bên trái kèm model, tỷ lệ, phong cách, thời gian, nhãn "sửa tiếp từ ảnh trước"
  khi `continuedFromImageId` có. Ảnh đã xóa hiện chỗ trống "Ảnh đã bị xóa". Job lỗi hiện thông báo an toàn.
- Cuộn lên đầu luồng → tải trang cũ hơn, giữ nguyên vị trí cuộn (không nhảy).
- Ô nhập tái sử dụng `PromptEditor` hiện có (phong cách, tỷ lệ, dán ảnh, Enter). Khi **cuộc này** có job chưa xong: khóa ô nhập,
  hiện lý do. Cuộc khác vẫn gửi được. Gặp `TOO_MANY_ACTIVE_GENERATIONS` thì báo và giữ nguyên prompt.
- Danh sách cuộc đánh dấu cuộc đang có job chưa xong (biểu tượng kèm chữ cho trình đọc màn hình). Hiện gợi ý một dòng khi cuộc đã có ảnh: "Lần tạo tiếp theo sẽ sửa từ ảnh gần nhất".
- Theo dõi job đang chạy: poll `GET /generations/:id` như hiện nay; mở lại trang thì lấy `activeGenerationId` từ cuộc để theo dõi
  tiếp, không tạo job mới.
- **Giữ cơ chế pending trong `sessionStorage`** (`pendingGeneration.ts`) nhưng lưu **theo từng cuộc** (khóa `threadId` hoặc "new"),
  vì giờ có thể nhiều cuộc cùng chờ. Lỗi mạng khi gửi:
  giữ `Idempotency-Key`, prompt, tùy chọn, hash ảnh như hiện nay; F5 rồi gửi lại dùng đúng key đó nên không tạo cuộc, job hay lượt thứ hai.
- Thẻ quota, dung lượng lưu trữ: chuyển vào ngăn phụ hoặc đầu cột trái; không bỏ thông tin.
- Mobile: danh sách cuộc thành ngăn trượt mở bằng nút; luồng tin và ô nhập chiếm toàn màn hình; không tràn ngang.
- Trang Lịch sử: job có `threadId` → thêm link "Mở trong cuộc" tới `/app/create/<threadId>`.

### 5.6 Kiểm thử bắt buộc

Backend (integration, MongoDB tạm, provider/storage stub, không gọi cloud thật):
- Cuộc mới khi không có `threadId`; replay cùng key không tạo cuộc/job/lượt thứ hai.
- Nối tiếp chọn đúng ảnh thành công mới nhất; bỏ qua job lỗi và ảnh đã xóa; ảnh nối tiếp + ảnh tự đính kèm ≤4.
- Hai request song song cùng cuộc → một job, còn lại `THREAD_BUSY`. Hai cuộc khác nhau (cách nhau >3 giây) → cả hai được nhận.
- Job thứ 4 chưa xong của user → `TOO_MANY_ACTIVE_GENERATIONS`, không trừ lượt.
- Khóa cuộc và `activeGenerationCount` được giải phóng đúng một lần ở mọi trạng thái kết thúc và sau recovery; recovery tính lại
  đúng khi có job đang chạy từ trước nâng cấp.
- Worker với N=3: ba job ở ba cuộc chạy cùng lúc (provider stub có độ trễ), job thứ tư chờ; không job nào bị nhận hai lần hay gọi
  provider hai lần; `stop()` chờ đủ.
- Fork: chỉ từ job thành công, ảnh chưa xóa, của chính user; không tạo job/lượt; prompt đầu nối từ ảnh seed; seed đã xóa → từ chữ.
- Ảnh mới nhất bị xóa → nối từ ảnh thành công còn lại gần nhất; tất cả đã xóa → tạo từ chữ.
- Có ảnh nối tiếp + 4 ảnh tự đính kèm → 400, không trừ lượt; không có ảnh nối tiếp + 4 ảnh → nhận.
- Replay cùng key sau lỗi mạng ở cuộc mới → cùng job, cùng cuộc.
- Ownership: cuộc, ảnh nối tiếp, luồng tin của user khác → 404; cuộc đã ẩn không nhận job.
- Đọc ảnh nối tiếp lỗi → không nhận job, không trừ lượt.
- Job cũ không có `threadId` vẫn hiện đúng ở `/generations` và Lịch sử.

Frontend: `npm run build` sạch; kiểm tra thủ công cuộn tải thêm, khóa ô nhập, mở lại giữa chừng, bàn phím, mobile.

## 6. Quyết định do người viết tự chốt (chủ dự án kiểm tra khi duyệt)

- Song song: khóa theo cuộc, tối đa 3 job chưa xong mỗi user, cooldown 3 giây, worker chạy tối đa 3 job cùng lúc (cấu hình được 1–4).
- Tách cuộc không tốn lượt, tên `<tên gốc> (nhánh)`, không chống bấm trùng ở server.
- Ảnh mới nhất bị xóa thì lùi về ảnh thành công còn lại gần nhất.
- Tên cuộc đặt một lần từ prompt đầu tiên; ẩn cuộc là vĩnh viễn, link tới cuộc đã ẩn báo không tìm thấy.
- Giữ `sessionStorage` cho yêu cầu đang chờ khi lỗi mạng.
- Có ảnh nối tiếp thì chỉ đính kèm thêm tối đa 3 ảnh.

## 7. Phần để người làm tự quyết

- Kích thước trang cho danh sách cuộc và luồng tin (đề xuất 20, tối đa 50 như hiện nay).
- Cách tách component cho trang hội thoại, miễn tái sử dụng `PromptEditor`, `PrivateImage`, token và icon có sẵn.
- Cách tạo ảnh đại diện nhỏ cho danh sách cuộc (dùng `contentUrl` hiện có là đủ).
- Thứ tự các bước triển khai và cách chia commit.
