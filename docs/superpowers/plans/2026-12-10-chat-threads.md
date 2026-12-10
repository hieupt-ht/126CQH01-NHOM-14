# Tạo ảnh dạng hội thoại (cuộc nối tiếp, tách cuộc, chạy song song) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Biến `/app/create` thành giao diện hội thoại: danh sách cuộc, luồng prompt → ảnh, prompt sau tự sửa tiếp từ ảnh trước, tách cuộc từ một ảnh, nhiều cuộc tạo song song và backend xử lý song song.

**Architecture:** Thêm collection `threads`; `generations` có `threadId` và `continuedFromImageId`. `GenerationService.accept` thay khóa "mỗi user một job" bằng khóa theo cuộc + bộ đếm tối đa 3 job/user, và tự chọn ảnh nối tiếp phía server. Worker chạy N job cùng lúc. Router `/threads` mới. Frontend tách trang tạo ảnh thành sidebar cuộc + timeline + ô nhập tái sử dụng `PromptEditor`.

**Tech Stack:** Node 24, Express 5, TypeScript ESM, Mongoose 9, Zod 4, sharp, `node:test` + `mongodb-memory-server` (replica set); React 19 + Vite, routing theo pathname.

**Spec:** [docs/superpowers/specs/2026-12-10-chat-threads-design.md](../specs/2026-12-10-chat-threads-design.md) — đọc cùng plan này.

## Global Constraints

- Làm trên nhánh mới `feat/chat-threads` tạo từ HEAD hiện tại; không đụng thay đổi chưa commit trong `AGENTS.md`.
- **Không tự commit/push.** Các bước "Commit" chỉ chạy khi chủ dự án cho phép trong phiên; nếu chưa, đánh dấu bước đã sẵn sàng và đi tiếp.
- Không thêm dependency. Không gọi Cloudflare/Cloudinary thật trong test; dùng provider/storage stub như `backend/tests/integration/product.test.ts`.
- Không đọc `.env`. Không log prompt, token, Base64 ảnh.
- Trạng thái job giữ nguyên: `queued → processing → saving → succeeded | failed | needs_review`. Không retry inference.
- Lỗi trả `{ success:false, error:{ code, message } }`, message tiếng Việt an toàn.
- Mã lỗi mới: `THREAD_BUSY` (409), `TOO_MANY_ACTIVE_GENERATIONS` (409), `CONTINUATION_IMAGE_UNAVAILABLE` (503). Cooldown vẫn trả `GENERATION_IN_PROGRESS` (409).
- Giá trị cố định: tối đa **3** job chưa xong/user; cooldown **3000 ms**; `GENERATION_WORKER_CONCURRENCY` số nguyên **1–4**, mặc định **3**; tên cuộc ≤**120** ký tự, tự đặt từ **60** ký tự đầu prompt; tên nhánh `<tên gốc> (nhánh)`; ảnh tự đính kèm tối đa **3** khi có ảnh nối tiếp, tổng ≤**4**; trang mặc định 20, tối đa 50.
- UI theo `writing-block.md`, `docs/design-system/IMPLEMENTED_UI_REFERENCE.md`, `docs/design-system/MOTION_AND_ICON_RULES.md`: chỉ dùng token có sẵn, icon trong `frontend/src/components/ui/Icon.tsx`, không control giả, có focus rõ, tôn trọng `prefers-reduced-motion`.
- Chế độ `VITE_UI_PREVIEW`: trang hội thoại hiện trạng thái rỗng kèm nhãn xem thử, không gọi API, giống hành vi hiện tại.

## Review Focus

1. **Ẩn cuộc khi job đang chạy** → job vẫn chạy xong, khóa cuộc và bộ đếm user được giải phóng, job vẫn hiện ở Lịch sử với `threadId: null`. Test ở Task 5.
2. **Ảnh nối tiếp bị xóa sau khi job đã được nhận** → job vẫn chạy bằng bản chụp checkpoint, không lỗi. Test ở Task 3.
3. **Gửi `threadId` của user khác hoặc chuỗi không phải ObjectId** → 404, không trừ lượt, không tạo cuộc. Test ở Task 5.
4. **Server khởi động lại khi đang có job chưa xong từ trước nâng cấp** (users.activeGenerationId cũ khác null, chưa có bộ đếm) → khóa được tính lại, user không bị kẹt. Test ở Task 2.
5. **Prompt đầu có emoji/ký tự ghép ở ranh giới 60 ký tự** → tên cuộc không bị cắt đôi cặp surrogate. Test ở Task 2.

---

## File Structure

**Backend**
- Create `backend/src/models/thread.model.ts` — schema `threads`.
- Modify `backend/src/models/generation.model.ts`, `user.model.ts`, `index.ts`.
- Create `backend/src/modules/generations/locks.ts` — giữ/nhả khóa cuộc + bộ đếm user, đối soát khi khởi động.
- Create `backend/src/modules/generations/continuation.ts` — chọn và nạp ảnh nối tiếp.
- Create `backend/src/modules/threads/title.ts` — tạo tên cuộc.
- Modify `backend/src/modules/generations/service.ts` — `accept`, worker song song, gọi `locks.ts`.
- Create `backend/src/modules/product/http-helpers.ts` — chuyển `objectId`, `pageQuery`, `cursorFor`, `jobDto` từ `product/routes.ts`, thêm tham số trường sắp xếp.
- Create `backend/src/modules/threads/routes.ts` — router `/threads`.
- Modify `backend/src/modules/product/routes.ts`, `backend/src/config/env.ts`, `backend/src/server.ts`, `.env.example`, `compose.yaml`.
- Tests: create `backend/tests/integration/threads-accept.test.ts`, `threads-continuation.test.ts`, `threads-api.test.ts`, `parallel-worker.test.ts`; modify các test đang dựa vào `users.activeGenerationId`.

**Frontend**
- Create `frontend/src/services/threads.ts` — type + API cuộc.
- Modify `frontend/src/services/resources.ts`, `generationSubmission.ts`, `pendingGeneration.ts`.
- Create `frontend/src/components/create/PromptEditor.tsx` (chuyển từ `CreateImagePage.tsx`), `ThreadSidebar.tsx`, `ThreadTimeline.tsx`, `TimelineEntry.tsx`, `ChatCreate.css`.
- Create `frontend/src/hooks/useThreadList.ts`, `useThreadTimeline.ts`.
- Modify `frontend/src/pages/create/CreateImagePage.tsx`, `frontend/src/App.tsx`, `frontend/src/pages/history/HistoryPage.tsx`.

**Docs**: `docs/backend/database-design.md`, `docs/backend/api-contract.md`, `docs/development/FRONTEND_BACKEND_CONTRACT.md`, `docs/technical-baseline/08-IMPLEMENTATION-STATUS.md`.

---

### Task 1: Mô hình dữ liệu

**Files:**
- Create: `backend/src/models/thread.model.ts`
- Modify: `backend/src/models/generation.model.ts`, `backend/src/models/user.model.ts`, `backend/src/models/index.ts`
- Test: `backend/tests/foundation.test.ts`

**Interfaces:**
- Produces:
  - `ThreadModel`, `type Thread = { userId: ObjectId; title: string; createdAt: Date; lastActivityAt: Date; activeGenerationId: ObjectId | null; forkedFrom: { threadId: ObjectId; generationId: ObjectId; imageId: ObjectId } | null; seedImageId: ObjectId | null; hiddenAt: Date | null }`, `type ThreadDocument = HydratedDocument<Thread>`. Collection `threads`, `autoIndex: false`, `timestamps: { createdAt: true, updatedAt: false }`.
  - Index `threads_user_activity`: `{ userId: 1, hiddenAt: 1, lastActivityAt: -1, _id: -1 }`.
  - `Generation.threadId: ObjectId | null` (mặc định null), `Generation.continuedFromImageId: ObjectId | null` (mặc định null); index `generations_user_thread`: `{ userId: 1, threadId: 1, createdAt: -1, _id: -1 }`.
  - `User.activeGenerationCount: number` (mặc định 0, min 0, max 3).
  - `createDeclaredIndexes()` tạo thêm index của `ThreadModel`; `index.ts` export `ThreadModel`.

- [ ] **Step 1: Viết test thất bại** trong `foundation.test.ts`: `test("threads: schema defaults and declared indexes")` — tạo một `ThreadModel` tối thiểu (`userId`, `title`, `lastActivityAt`), assert `activeGenerationId === null`, `forkedFrom === null`, `seedImageId === null`, `hiddenAt === null`; assert `title` dài 121 ký tự bị `validateSync()` báo lỗi; assert `new GenerationModel({...}).threadId === null`; assert `new UserModel({...}).activeGenerationCount === 0` và giá trị 4 bị báo lỗi; assert danh sách index của `ThreadModel.schema.indexes()` chứa `threads_user_activity` và của `GenerationModel` chứa `generations_user_thread`.
- [ ] **Step 2: Chạy** `cd backend && npx tsx --test tests/foundation.test.ts` — Expected: FAIL (không import được `ThreadModel`).
- [ ] **Step 3: Cài đặt** schema theo Interfaces. `title`: `String`, required, `trim`, `minlength: 1`, `maxlength: 120`.
- [ ] **Step 4: Chạy lại** lệnh Step 2 — Expected: PASS. Chạy `npm run build` — Expected: không lỗi.
- [ ] **Step 5: Commit** `feat(threads): add thread model and generation thread fields`.

---

### Task 2: Khóa theo cuộc, giới hạn 3 job, cuộc mới trong `accept`

**Files:**
- Create: `backend/src/modules/generations/locks.ts`, `backend/src/modules/threads/title.ts`
- Modify: `backend/src/modules/generations/service.ts` (`accept`, `terminal`, nhánh thành công trong worker, `failBeforeDispatch`, `start`)
- Test: create `backend/tests/integration/threads-accept.test.ts`; modify `backend/tests/integration/postmerge-recovery.test.ts`, `product.test.ts`, `style-presets.test.ts`, `backend/tests/browser/library-history.ts`, `backend/tests/foundation.test.ts`

**Interfaces:**
- Consumes: Task 1 models.
- Produces:
  - `threadTitleFromPrompt(prompt: string): string` — NFC, gộp khoảng trắng, lấy tối đa 60 **code point** (`Array.from`), thêm `…` nếu bị cắt; rỗng → `"Cuộc tạo ảnh"`.
  - `forkTitle(parentTitle: string): string` — `parentTitle + " (nhánh)"`, cắt phần tên gốc theo code point để tổng ≤120.
  - `acquireGenerationLocks(input: { userId: Types.ObjectId; threadId: Types.ObjectId; generationId: Types.ObjectId; now: Date; cooldownMs: number }, session: ClientSession): Promise<void>` — thứ tự kiểm tra và mã lỗi theo spec §5.3 (cooldown → `GENERATION_IN_PROGRESS`; khóa cuộc → `THREAD_BUSY`; `activeGenerationCount < 3` → `TOO_MANY_ACTIVE_GENERATIONS`). Cập nhật `users.lastGenerationAt`, `threads.lastActivityAt`.
  - `releaseGenerationLocks(job: { _id: Types.ObjectId; userId: Types.ObjectId; threadId?: Types.ObjectId | null }, session: ClientSession): Promise<void>` — nhả khóa cuộc có điều kiện bằng `job._id`; chỉ khi nhả được mới `$inc: { activeGenerationCount: -1 }` (điều kiện `> 0`). Job không có `threadId` (job cũ) → giảm bộ đếm có điều kiện `> 0` một lần, theo cờ `users.activeGenerationId === job._id` nếu còn, rồi đặt nó về null.
  - `reconcileGenerationLocks(): Promise<void>` — với mọi job có `status ∈ {queued, processing, saving}`: đặt `threads.activeGenerationId` theo job; đặt `users.activeGenerationCount` = số job chưa xong của user; đặt `users.activeGenerationId = null` cho mọi user; cuộc không còn job chưa xong → `activeGenerationId = null`. Gọi một lần trong `start()` trước vòng worker.
  - `GenerationService.accept(userId, requestKey, prompt, presentation?, referenceImage?, expectedReferenceSha256?, threadId?: Types.ObjectId | null): Promise<GenerationDocument | null>` — tham số thứ 7 mới. Không có → tạo cuộc mới trong cùng transaction (`title = threadTitleFromPrompt(prompt)`, `lastActivityAt = now`). Có → cuộc phải `{ _id, userId, hiddenAt: null }`, không thấy → 404 `NOT_FOUND` ("Không tìm thấy cuộc tạo ảnh."). Job lưu `threadId`. Fingerprint thêm `threadId` (chuỗi id hoặc `"new"`) chỉ khi `threadId` được truyền, để fingerprint job cũ không đổi. Replay khi không truyền `threadId` trả job cũ dù job đó đã có cuộc.
  - `GenerationOptions` thêm `workerConcurrency?: number` (dùng ở Task 4).
  - Thôi ghi `users.activeGenerationId` ở mọi chỗ; thay 3 chỗ `UserModel.updateOne({ _id: job.userId, activeGenerationId: ... }, { $set: { activeGenerationId: null } })` bằng `releaseGenerationLocks(job, session)`.

- [ ] **Step 1: Viết test thất bại** `threads-accept.test.ts` (replica set như `product.test.ts`, provider stub không bao giờ được gọi, `cooldownMs: 0` trừ test cooldown):
  - `accept without threadId creates one thread and replay reuses it` — gọi 2 lần cùng key: `ThreadModel.countDocuments() === 1`, cùng `job._id`, `DailyUsage.reservedRequests === 1`, `thread.title === threadTitleFromPrompt(prompt)`, `thread.activeGenerationId` = job id, `user.activeGenerationCount === 1`.
  - `same thread second job is THREAD_BUSY` — `Promise.allSettled` hai `accept` khác key cùng `threadId`: đúng 1 fulfilled, 1 rejected `code === "THREAD_BUSY"`, `reservedRequests === 1`.
  - `three threads accepted, fourth TOO_MANY_ACTIVE_GENERATIONS` — 4 lần không có `threadId`: lần 4 rejected đúng mã, không tạo cuộc thứ 4, `reservedRequests === 3`.
  - `cooldown 3000ms returns GENERATION_IN_PROGRESS` — service `cooldownMs: 3000`, hai `accept` liên tiếp khác cuộc: lần 2 rejected `GENERATION_IN_PROGRESS`.
  - `foreign or hidden thread is NOT_FOUND without quota` — `threadId` của user B, và cuộc đã `hiddenAt`: rejected status 404, `reservedRequests` không đổi, không có job mới.
  - `terminal states release thread and counter exactly once` — dùng `service.runOnce()` với provider trả lỗi (→ `failed`) và trả ảnh (→ `succeeded`): sau mỗi job `thread.activeGenerationId === null`, `user.activeGenerationCount === 0`; gọi lại `runOnce()` không làm bộ đếm âm.
  - `reconcile repairs legacy and stale locks` (Review Focus 4) — tạo trực tiếp user có `activeGenerationId` = job `processing` không có `threadId`, `activeGenerationCount: 0`, cùng một cuộc có `activeGenerationId` trỏ tới job đã `succeeded`; gọi `reconcileGenerationLocks()`: `user.activeGenerationCount === 1`, `user.activeGenerationId === null`, cuộc kia `activeGenerationId === null`.
  - `thread title keeps surrogate pairs` (Review Focus 5) — `threadTitleFromPrompt("a".repeat(59) + "😀b")` kết thúc bằng `"😀…"`, không chứa nửa cặp surrogate (`/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/` không khớp); `forkTitle("x".repeat(120)).length <= 120` và kết thúc bằng `" (nhánh)"`.
- [ ] **Step 2: Chạy** `cd backend && npx tsx --test tests/integration/threads-accept.test.ts` — Expected: FAIL.
- [ ] **Step 3: Cài đặt** `title.ts`, `locks.ts`, sửa `accept` và 3 chỗ nhả khóa, gọi `reconcileGenerationLocks()` trong `start()`.
- [ ] **Step 4: Chạy lại** Step 2 — Expected: PASS.
- [ ] **Step 5: Sửa test cũ** dựa vào `users.activeGenerationId`: đổi assertion `activeGenerationId === null` thành `activeGenerationCount === 0`; chỗ reset `{ $set: { activeGenerationId: null } }` thành `{ $set: { activeGenerationCount: 0 } }` kèm `ThreadModel.updateMany({}, { $set: { activeGenerationId: null } })`; test "active-race" trong `postmerge-recovery.test.ts` đổi sang hai request **cùng `threadId`** và kỳ vọng `THREAD_BUSY`; `style-presets.test.ts:163` kiểm tra `ThreadModel.findById(dto.threadId).activeGenerationId` thay cho user. Không đổi ý nghĩa các test khác.
- [ ] **Step 6: Chạy** `cd backend && npm test && npm run test:integration` — Expected: tất cả PASS.
- [ ] **Step 7: Commit** `feat(threads): per-thread locks and active generation cap`.

---

### Task 3: Ảnh nối tiếp

**Files:**
- Create: `backend/src/modules/generations/continuation.ts`
- Modify: `backend/src/modules/generations/service.ts` (`accept`, `matchReplay`)
- Test: create `backend/tests/integration/threads-continuation.test.ts`

**Interfaces:**
- Consumes: Task 2 `accept(..., threadId)`, `normalizeReferenceImage` (`reference-image.ts`), `digest` (`storage.ts`), `StorageRegistry.forObject`.
- Produces:
  - `findContinuationImage(userId: Types.ObjectId, thread: ThreadDocument, session?: ClientSession): Promise<ImageDocument | null>` — job mới nhất của cuộc có `status: "succeeded"` và ảnh `{ userId, deletedAt: null }` tồn tại (duyệt theo `createdAt: -1, _id: -1`, bỏ qua ảnh đã xóa); không có → ảnh `thread.seedImageId` nếu `{ userId, deletedAt: null }`; không có → null.
  - `loadContinuationReference(image: ImageDocument, storage: ImageStorage): Promise<NormalizedReferenceImage>` — đọc hết stream, `normalizeReferenceImage(bytes, "image/" + image.format, digest(bytes))`; mọi lỗi đọc → `AppError(503, "CONTINUATION_IMAGE_UNAVAILABLE", "Chưa đọc được ảnh trước để sửa tiếp. Yêu cầu chưa được tạo; vui lòng thử lại.")`.
  - Trong `accept` khi có `threadId` và **không phải replay**: tìm + nạp ảnh nối tiếp **trước** transaction (để lỗi đọc không giữ quota), đặt vào đầu mảng ảnh tham chiếu; ảnh người dùng đính kèm > 3 khi có ảnh nối tiếp → `AppError(400, "INVALID_REFERENCE_IMAGE", "Cuộc này đã dùng ảnh trước làm tham chiếu; chỉ đính kèm thêm tối đa 3 ảnh.")`. Job lưu `continuedFromImageId`. Model chọn theo tổng số ảnh như hiện nay. Lưu `referenceImages`/`referenceImage` theo quy tắc hiện có (1 ảnh → `referenceImage`, >1 → `referenceImages`).
  - Fingerprint và `matchReplay` chỉ dùng hash ảnh người dùng đính kèm; khi job có `continuedFromImageId`, `matchReplay` bỏ hash đầu tiên của job trước khi so sánh.
  - Nhánh `REFERENCE_IMAGE_REQUIRED` hiện có chỉ xét ảnh người dùng.

- [ ] **Step 1: Viết test thất bại** `threads-continuation.test.ts` (storage stub ghi nhận `openRead` và trả PNG 64×64; provider stub ghi lại `referenceImages.length` mỗi lần gọi):
  - `first job in new thread is text-only` — `job.model` là FLUX.1 Schnell, `continuedFromImageId === null`.
  - `next job continues from latest succeeded image` — chạy job 1 tới `succeeded`, `accept` job 2 cùng cuộc: `continuedFromImageId` = ảnh job 1, `model` = Klein, provider nhận đúng 1 ảnh.
  - `skips failed jobs and deleted images` — job 1 thành công, job 2 failed, job 3 thành công rồi xóa ảnh (`deletedAt`): job 4 nối từ ảnh job 1.
  - `all images deleted falls back to text` — `continuedFromImageId === null`, model text.
  - `continuation plus 4 attachments is 400 without quota`; `no continuation plus 4 attachments accepted`.
  - `storage read failure is CONTINUATION_IMAGE_UNAVAILABLE without quota or job`.
  - `replay same key does not re-pick continuation` — xóa ảnh nối tiếp sau khi nhận, replay cùng key + cùng body: cùng job, không lỗi `IDEMPOTENCY_CONFLICT`, không gọi `openRead` thêm.
  - `deleting continuation image after accept still succeeds` (Review Focus 2) — sau `accept`, soft-delete ảnh nối tiếp, `runOnce()`: job `succeeded`, provider nhận 1 ảnh.
  - `seed image used for first job in forked thread` — tạo cuộc trực tiếp với `seedImageId`: job đầu nối từ seed; seed đã xóa → text.
- [ ] **Step 2: Chạy** `cd backend && npx tsx --test tests/integration/threads-continuation.test.ts` — Expected: FAIL.
- [ ] **Step 3: Cài đặt** theo Interfaces. Storage dùng `this.registry?.forObject(image.storage) ?? this.storage`.
- [ ] **Step 4: Chạy lại** Step 2 và `npm run test:integration` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(threads): continue from latest image in thread`.

---

### Task 4: Worker song song và cấu hình

**Files:**
- Modify: `backend/src/modules/generations/service.ts` (`start`, `stop`, `runOnce`), `backend/src/config/env.ts`, `backend/src/server.ts`, `.env.example`, `compose.yaml`
- Test: create `backend/tests/integration/parallel-worker.test.ts`; modify `backend/tests/foundation.test.ts` (env)

**Interfaces:**
- Consumes: Task 2 `reconcileGenerationLocks`.
- Produces:
  - `AppConfig.generationWorkerConcurrency: number` đọc từ `GENERATION_WORKER_CONCURRENCY` bằng `readInteger(source, key, 3, 1, 4)`.
  - `server.ts` truyền `cooldownMs: 3000`, `workerConcurrency: config.generationWorkerConcurrency`.
  - Tách `runOnce()` thành `private recoverStale(): Promise<boolean>` (nhánh lease hết hạn hiện có) và `private claimAndProcess(): Promise<boolean>` (nhận một job `queued`/`saving` hết lease và xử lý). `runOnce()` giữ nguyên hành vi công khai: `recoverStale()` rồi `claimAndProcess()` một lần — để test cũ không đổi.
  - `start()`: gọi `reconcileGenerationLocks()`, rồi một vòng duy trì tối đa `workerConcurrency ?? 1` lời gọi `claimAndProcess()` đang chạy (Set các promise); vòng tick 2000 ms chạy `recoverStale()` + `cleanup()` không chồng lên chính nó và nạp thêm chỗ rảnh. `stop()` dừng nhận mới và `await` toàn bộ promise đang chạy.

- [ ] **Step 1: Viết test thất bại** `parallel-worker.test.ts`:
  - `three jobs in three threads run concurrently` — provider stub chờ một `Promise` do test điều khiển và đếm số lời gọi đồng thời; service `workerConcurrency: 3`, `start()`; `accept` 3 job ở 3 cuộc (3 user khác nhau để không chạm giới hạn 3 của một user khi thêm job thứ 4): đợi tới khi provider đang có 3 lời gọi đồng thời; job thứ 4 (user khác) vẫn `queued`; thả provider: cả 4 `succeeded`, tổng số lời gọi provider = 4 (không job nào bị gọi hai lần).
  - `stop waits for in-flight jobs` — khi 2 job đang chờ provider, gọi `stop()` rồi thả provider: `stop()` chỉ resolve sau khi cả 2 job ra khỏi `processing`.
  - `concurrency 1 keeps sequential behavior` — `workerConcurrency` không truyền: số lời gọi đồng thời tối đa 1.
  - Trong `foundation.test.ts`: `GENERATION_WORKER_CONCURRENCY` mặc định 3; `"0"`, `"5"`, `"abc"` ném `EnvironmentValidationError`.
- [ ] **Step 2: Chạy** `cd backend && npx tsx --test tests/integration/parallel-worker.test.ts tests/foundation.test.ts` — Expected: FAIL.
- [ ] **Step 3: Cài đặt** theo Interfaces. Thêm `GENERATION_WORKER_CONCURRENCY=3` vào `.env.example` và `compose.yaml` (`${GENERATION_WORKER_CONCURRENCY:-3}`).
- [ ] **Step 4: Chạy** `npm run build && npm test && npm run test:integration` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(worker): process generations concurrently`.

---

### Task 5: API cuộc, tách cuộc, `threadId` trong tạo ảnh

**Files:**
- Create: `backend/src/modules/product/http-helpers.ts`, `backend/src/modules/threads/routes.ts`
- Modify: `backend/src/modules/product/routes.ts`; docs `docs/backend/api-contract.md`, `docs/development/FRONTEND_BACKEND_CONTRACT.md`, `docs/backend/database-design.md`, `docs/technical-baseline/08-IMPLEMENTATION-STATUS.md`
- Test: create `backend/tests/integration/threads-api.test.ts`

**Interfaces:**
- Consumes: Task 2 `accept(..., threadId)`, `forkTitle`; Task 1 models.
- Produces:
  - `http-helpers.ts`: `objectId(value: unknown): Types.ObjectId`; `pageQuery(query: unknown, field?: "createdAt" | "lastActivityAt"): { limit: number; filter: object }`; `cursorFor(records: { _id: Types.ObjectId }[], limit: number, field?: "createdAt" | "lastActivityAt"): string | null` (cursor JSON `{ id, date }` như hiện nay, `date` lấy từ trường đó); `jobDto(job: GenerationDocument, visibleThreadIds?: Set<string>)` thêm `threadId` (string chỉ khi `job.threadId` thuộc `visibleThreadIds`, còn lại null) và `continuedFromImageId`. `product/routes.ts` import từ đây, hành vi cũ không đổi.
  - `threadDto(thread: ThreadDocument, extras: { coverImageId: string | null; forkedFromTitle?: string })` → `{ id, title, createdAt, lastActivityAt, activeGenerationId, seedImageId, forkedFrom: { threadId, title? } | null, coverImageUrl }` (`coverImageUrl` = `/api/v1/images/<id>/content` của ảnh thành công mới nhất chưa xóa, hoặc seed, hoặc null).
  - `createThreadRouter(owner: (response: Response) => Types.ObjectId): Router`, mount trong `createProductRouter` bằng `router.use("/threads", createThreadRouter(owner))` **sau** middleware session/CSRF.
  - Endpoint (đều lọc `userId` và `hiddenAt: null`, không thấy → 404 `NOT_FOUND`):
    - `GET /threads?cursor=&limit=` — sắp `lastActivityAt: -1, _id: -1`.
    - `GET /threads/:id`.
    - `GET /threads/:id/generations?cursor=&limit=` — job của cuộc, `createdAt: -1, _id: -1`, item = `jobDto` + `imageDeleted` như `/generations`.
    - `PATCH /threads/:id` body `z.object({ title: z.string().trim().min(1).max(120) }).strict()` → 200 thread DTO.
    - `DELETE /threads/:id` → đặt `hiddenAt`, 204.
    - `POST /threads/:id/fork` body `z.object({ generationId: z.string() }).strict()` → job phải `{ userId, threadId: :id, status: "succeeded" }` có ảnh chưa xóa, không thì 404; tạo cuộc theo spec §5.3b; 201 thread DTO.
  - `POST /generations`: thêm trường `threadId` (chuỗi 24 hex, tùy chọn) vào schema JSON và tập trường cho phép của multipart; chuỗi sai dạng → 404 `NOT_FOUND`; truyền `objectId(threadId)` vào `accept`. Response và `GET /generations`, `GET /generations/:id` dùng `jobDto` có `threadId` (chỉ khi cuộc chưa ẩn).

- [ ] **Step 1: Viết test thất bại** `threads-api.test.ts` (HTTP như `library-history.test.ts`, hai tài khoản A/B, `GenerationService` với provider/storage stub):
  - `POST /generations without threadId returns threadId and lists the thread` — 202 có `threadId`; `GET /threads` có đúng cuộc đó với `title`, `activeGenerationId` = job id.
  - `GET /threads paginates by lastActivityAt` — 25 cuộc: trang 1 có 20 + `nextCursor`, trang 2 có 5, không trùng; cuộc vừa có job mới lên đầu.
  - `GET /threads/:id/generations returns newest first with imageDeleted`.
  - `rename and hide` — PATCH đổi tên (title 121 ký tự → 400); DELETE → 204, `GET /threads/:id` → 404, `/threads/:id/generations` → 404, cuộc biến mất khỏi danh sách, `GET /generations` của job đó có `threadId: null`, `POST /generations` với `threadId` đó → 404.
  - `hide while job running releases locks` (Review Focus 1) — nhận job, DELETE cuộc, `runOnce()`: job `succeeded`, `user.activeGenerationCount === 0`, cuộc `activeGenerationId === null`.
  - `fork from succeeded image` — 201, `forkedFrom.threadId` = cuộc gốc, `title` = `forkTitle(gốc)`, `seedImageId` = ảnh; không có job mới, `reservedRequests` không đổi, `openRead` không bị gọi; fork từ job failed, job của cuộc khác, ảnh đã xóa → 404.
  - `ownership` (Review Focus 3) — B gọi mọi endpoint `/threads/:idCủaA...` → 404; `POST /generations` với `threadId` của A dưới tên B → 404 không trừ lượt; `threadId: "abc"` → 404.
  - `CSRF required on PATCH/DELETE/fork` — thiếu `X-CSRF-Token` → 403 như các mutation khác.
- [ ] **Step 2: Chạy** `cd backend && npx tsx --test tests/integration/threads-api.test.ts` — Expected: FAIL.
- [ ] **Step 3: Cài đặt** `http-helpers.ts` (chuyển nguyên code, thêm tham số `field`), `threads/routes.ts`, sửa `product/routes.ts`.
- [ ] **Step 4: Chạy** `npm run build && npm test && npm run test:integration` — Expected: PASS.
- [ ] **Step 5: Cập nhật docs**: thêm collection `threads` và các trường mới (6 collection) vào `database-design.md`; endpoint, DTO, mã lỗi mới vào `api-contract.md` và `FRONTEND_BACKEND_CONTRACT.md`; mục "Cuộc tạo ảnh — 10/12/2026 (CONFIRMED)" vào `08-IMPLEMENTATION-STATUS.md` ghi rõ chủ dự án cho phép mở trước nghiệm thu, giới hạn 3 job/user, cooldown 3 giây, worker song song mặc định 3, chưa kiểm thử live.
- [ ] **Step 6: Commit** `feat(threads): thread API, fork and threadId on generations`.

---

### Task 6: Service frontend cho cuộc

**Files:**
- Create: `frontend/src/services/threads.ts`
- Modify: `frontend/src/services/resources.ts`, `frontend/src/services/generationSubmission.ts`, `frontend/src/services/pendingGeneration.ts`, `frontend/src/pages/create/CreateImagePage.tsx` (chỉ cập nhật lời gọi để vẫn build được)

**Interfaces:**
- Consumes: API Task 5.
- Produces:
  - `type ThreadRecord = { id: string; title: string; createdAt: string; lastActivityAt: string; activeGenerationId: string | null; seedImageId: string | null; forkedFrom: { threadId: string; title?: string } | null; coverImageUrl: string | null }`.
  - `listThreads(cursor?: string): Promise<Page<ThreadRecord>>`, `getThread(id: string): Promise<ThreadRecord>`, `listThreadGenerations(id: string, cursor?: string): Promise<Page<GenerationRecord>>`, `renameThread(id: string, title: string): Promise<ThreadRecord>`, `hideThread(id: string): Promise<void>`, `forkThread(id: string, generationId: string): Promise<ThreadRecord>` — đều qua `api()` hiện có.
  - `GenerationRecord` thêm `threadId: string | null; continuedFromImageId: string | null`.
  - `PendingGeneration` thêm `threadId: string | null`. `restorePending(userId: string, threadId: string | null)`, `persistPending(userId, value)` (khóa theo `value.threadId`), `clearPending(userId: string, threadId: string | null)`; khóa sessionStorage `"flux.pending-generation." + userId + "." + (threadId ?? "new")`. Khóa cũ không có hậu tố được đọc như `threadId: null` một lần rồi xóa.
  - `submitGeneration({ ..., threadId: string | null })` gửi `threadId` trong JSON hoặc `form.set("threadId", ...)` khi khác null.
- [ ] **Step 1: Cài đặt** theo Interfaces (frontend chưa có test runner; không thêm dependency).
- [ ] **Step 2: Chạy** `cd frontend && npm run build` — Expected: build thành công, không lỗi type.
- [ ] **Step 3: Commit** `feat(frontend): thread API services and per-thread pending requests`.

---

### Task 7: Giao diện hội thoại

**Files:**
- Create: `frontend/src/components/create/PromptEditor.tsx` (chuyển `PromptEditor` từ `CreateImagePage.tsx`, giữ nguyên props), `ThreadSidebar.tsx`, `ThreadTimeline.tsx`, `TimelineEntry.tsx`, `frontend/src/components/create/ChatCreate.css`, `frontend/src/hooks/useThreadList.ts`, `frontend/src/hooks/useThreadTimeline.ts`
- Modify: `frontend/src/pages/create/CreateImagePage.tsx`, `frontend/src/pages/create/CreateImagePage.css`, `frontend/src/App.tsx`

**Interfaces:**
- Consumes: Task 6 services/types; `PrivateImage`, `Icon`, `DashboardLayout` có sẵn.
- Produces:
  - `App.tsx`: `/app/create` → `<CreateImagePage threadId={null} />`; `/^\/app\/create\/([a-f0-9]{24})$/i` → `<CreateImagePage threadId={id} />`; dạng khác dưới `/app/create/` → `NotFoundPage`.
  - `useThreadList(): { threads: ThreadRecord[]; loading: boolean; error: string; loadMore(): void; hasMore: boolean; refresh(): void; upsert(thread: ThreadRecord): void; remove(id: string): void }`.
  - `useThreadTimeline(threadId: string | null): { entries: GenerationRecord[] /* cũ → mới */; thread: ThreadRecord | null; loading: boolean; error: string; notFound: boolean; loadOlder(): Promise<void>; hasOlder: boolean; append(job: GenerationRecord): void; replace(job: GenerationRecord): void }` — poll `GET /generations/:id` mỗi 3000 ms cho mọi entry chưa kết thúc; lỗi poll không tạo job mới.
  - `ThreadSidebar` props `{ threads; activeId: string | null; onNew(): void; onRename(id, title): void; onHide(id): void; loadMore(); hasMore; loading }` — nhóm Hôm nay / Hôm qua / 7 ngày trước / Cũ hơn theo `Asia/Ho_Chi_Minh`; mục có `activeGenerationId` hiện icon `sparkles` kèm chữ ẩn "Đang tạo"; menu `more` có Đổi tên (input inline, Enter lưu, Esc hủy) và Ẩn cuộc (dialog xác nhận dùng `dialogFocus.ts`).
  - `TimelineEntry` props `{ job: GenerationRecord; onFork(generationId: string): void; forking: boolean }` — prompt bên phải; ảnh `PrivateImage` bên trái kèm model, tỷ lệ, phong cách, thời gian; nhãn "Sửa tiếp từ ảnh trước" khi `continuedFromImageId`; nút Tải, Mở chi tiết, "Tách cuộc từ ảnh này" (chỉ khi `succeeded` và chưa xóa); trạng thái queued "Đang chờ", processing "Đang tạo", saving "Đang lưu", failed/needs_review hiện `error.message`; ảnh đã xóa hiện "Ảnh đã bị xóa".
  - `ThreadTimeline` props `{ entries; thread; hasOlder; loadOlder; onFork }` — đầu luồng cuộc tách: ảnh seed + "Tách từ cuộc <tên>" (link khi có `forkedFrom.title`), seed xóa → "Ảnh khởi đầu đã bị xóa"; IntersectionObserver ở đầu danh sách gọi `loadOlder`, giữ vị trí cuộn bằng chênh lệch `scrollHeight`; tự cuộn xuống đáy khi thêm entry mới nếu người dùng đang ở đáy; vùng `aria-live="polite"` báo đổi trạng thái.
  - `CreateImagePage({ threadId }: { threadId: string | null })`: lưới sidebar + timeline + `PromptEditor` cố định đáy. Gửi: `submitGeneration({..., threadId })`; cuộc mới thành công → `history.replaceState(null, "", "/app/create/" + job.threadId)`, cập nhật sidebar, đổi `threadId` hiện tại không reload. Ô nhập khóa khi cuộc có entry chưa kết thúc, hiện lý do. Khi cuộc đã có ảnh thành công chưa xóa (hoặc seed): dòng "Lần tạo tiếp theo sẽ sửa từ ảnh gần nhất" và giới hạn đính kèm 3. Lỗi `TOO_MANY_ACTIVE_GENERATIONS`, `THREAD_BUSY`, `GENERATION_IN_PROGRESS`, `CONTINUATION_IMAGE_UNAVAILABLE` hiện message từ server, giữ nguyên prompt. Fork → `forkThread` rồi `location.assign("/app/create/" + id)`. `notFound` → thông báo + link `/app/create`. Thẻ lượt dùng và "Ảnh đang lưu" chuyển vào cuối sidebar. Bỏ `CreateHero` và dải "Ảnh gần đây" trên trang này. Khôi phục pending theo `restorePending(userId, threadId)` như hiện nay.
  - Mobile (< 768px): sidebar thành ngăn trượt mở bằng nút `menu`, đóng bằng Esc/nút `close`, trả focus về nút mở; không tràn ngang.
  - `VITE_UI_PREVIEW=true`: sidebar rỗng, timeline trạng thái rỗng kèm nhãn xem thử, gửi chỉ hiện thông báo như hiện nay.
- [ ] **Step 1: Chuyển `PromptEditor`** sang file riêng, không đổi hành vi; `npm run build` — Expected: thành công.
- [ ] **Step 2: Cài đặt** hooks, component, CSS (chỉ token trong `frontend/src/styles/tokens.css`), sửa `CreateImagePage` và `App.tsx`.
- [ ] **Step 3: Chạy** `cd frontend && npm run build` — Expected: thành công.
- [ ] **Step 4: Kiểm tra trên trình duyệt** với backend `npm run dev:local` (generation tắt → dùng thêm một lần chạy có provider stub nếu cần) hoặc `VITE_UI_PREVIEW=false` + dữ liệu test. Checklist, ghi kết quả thật vào báo cáo:
  - Tạo cuộc mới → URL đổi sang `/app/create/<id>`, cuộc lên đầu sidebar.
  - Gửi tiếp trong cuộc → nhãn "Sửa tiếp từ ảnh trước"; ô nhập khóa khi đang chạy; cuộc khác gửi được cùng lúc.
  - Cuộn lên tải thêm không nhảy vị trí; F5 giữa chừng vẫn theo dõi job.
  - Tách cuộc → mở cuộc mới với ảnh seed, cuộc gốc không đổi.
  - Đổi tên, ẩn cuộc; bàn phím đi được toàn bộ; 375px không tràn ngang; `prefers-reduced-motion` không có chuyển động trang trí.
- [ ] **Step 5: Commit** `feat(create): chat-style threads UI`.

---

### Task 8: Lịch sử liên kết tới cuộc và kiểm tra cuối

**Files:**
- Modify: `frontend/src/pages/history/HistoryPage.tsx`
- Test: chạy toàn bộ

**Interfaces:**
- Consumes: `GenerationRecord.threadId` (Task 6).
- Produces: dòng bảng, thẻ mobile và ngăn chi tiết có link "Mở trong cuộc" tới `/app/create/<threadId>` khi `threadId` khác null; job cũ không có link.

- [ ] **Step 1: Cài đặt** link.
- [ ] **Step 2: Chạy** `cd backend && npm run build && npm test && npm run test:integration` và `cd frontend && npm run build` — Expected: tất cả PASS, dán output thật vào báo cáo.
- [ ] **Step 3: Kiểm tra trên trình duyệt** link từ Lịch sử mở đúng cuộc; job của cuộc đã ẩn không có link.
- [ ] **Step 4: Báo cáo** theo `AGENTS.md` §10: file đã đổi, quyết định CONFIRMED/PROPOSAL/OPEN QUESTION, kiểm tra đã chạy, giới hạn (chưa thử Cloudflare/Cloudinary live, RAM khi chạy 3 job trên VM chưa đo).
- [ ] **Step 5: Commit** `feat(history): link jobs to their thread`.
