# Ảnh động trong khung chat — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Đưa luồng tạo ảnh động vào khung nhập của chat. Video hiện dưới ảnh gốc trong timeline. Timeline được cao hơn.

**Architecture:**
- **Backend:** timeline của thread trả kèm `videos` cho mỗi lần tạo có ảnh.
- **Frontend:** logic gọi API của ảnh động tách thành hook `useMotionJob`. Khung nhập có chế độ ảnh động (`MotionComposer`). `TimelineEntry` hiển thị `MotionResult`.

**Tech Stack:** Express + Mongoose (TS, `tsx --test`), React + Vite (TS strict).

**Spec:** `docs/superpowers/specs/2026-12-11-motion-in-chat-design.md`

## Global Constraints

- **Màu:** chỉ dùng token có sẵn (`writing-block.md`, FLUX-UI-001), không dùng màu hardcode.
- **Không tạo trùng:**
  - Không thêm dependency.
  - Giữ `Idempotency-Key` và không tự gửi lại khi tạo video.
- **Truy vấn:** mọi truy vấn video lọc theo `userId` của session.
- **Trạng thái hiển thị bằng chữ:** dùng `role="status"`, và tôn trọng `prefers-reduced-motion`.

## Review Focus

- **Video của user khác hoặc của ảnh khác không được lẫn vào entry.** Có test cho hàm nhóm video theo ảnh.
- **Tính năng video tắt** (thiếu dependency `video`): timeline trả `videos: []` và vẫn chạy bình thường.
- **Đang gửi video thì không đổi chế độ được.** Chuyển chế độ khi đang gửi không được tạo request mới. Nút ✕ và Esc bị khóa trong lúc gửi.
- **Thoát chế độ ảnh động không làm mất chữ** đang gõ cho prompt tạo ảnh.
- **Video `processing` sau khi tải lại trang** tiếp tục được hỏi trạng thái cho tới khi xong hoặc lỗi.

---

### Task 1: Backend — `videos` trong timeline

**Files:**
- Modify: `backend/src/modules/video/video.ts`
- Modify: `backend/src/modules/threads/routes.ts`
- Modify: `backend/src/modules/product/routes.ts:68`
- Test: `backend/tests/video.test.ts`
- Docs: `docs/development/FRONTEND_BACKEND_CONTRACT.md`

**Interfaces:**
- Produces:
  - `type VideoSummary = { id: string; imageId: string; status: string; prompt: string; durationSeconds: number; createdAt: Date; contentUrl: string | null }`
  - `groupVideosByImage(records): Map<string, VideoSummary[]>`, sắp xếp từ cũ đến mới.
  - Method `VideoExperiment.listForImages(userId: string, imageIds: string[]): Promise<Map<string, VideoSummary[]>>`.
  - `createThreadRouter(owner, videos?: Pick<VideoExperiment, "listForImages">)`.

Steps:
- [ ] **Viết test cho `groupVideosByImage`:**
  - 2 ảnh, 3 record: mỗi ảnh nhận đúng record của nó, theo thứ tự `createdAt` tăng dần.
  - `contentUrl` là `/api/v1/video-experiment/<id>/content` chỉ khi `status === "succeeded"` và `bytes > 0`, ngược lại là `null`.
- [ ] **Implement và thêm `listForImages`:**
  - Query `Receipt.find({ userId, imageId: { $in } })`, sort `createdAt: 1`, giới hạn 200.
  - Lấy mọi status. Status `processing` mà không còn trong RAM thì trả `"needs_review"` theo logic `state()` hiện có.
- [ ] **Gắn vào thread route:** route `/:id/generations` gắn `videos: map.get(String(job.imageId)) ?? []` cho mỗi item. Không có `videos` dependency thì trả `[]`.
- [ ] **Truyền dependency:** product router truyền `dependencies.video` vào `createThreadRouter`.
- [ ] **Kiểm tra:** `npm run build && npm test` trong `backend/` đều qua.
- [ ] **Cập nhật contract.**

### Task 2: Frontend — hook `useMotionJob` và `MotionPreview` dùng lại hook

**Files:**
- Create: `frontend/src/hooks/useMotionJob.ts`
- Modify: `frontend/src/components/create/MotionPreview.tsx`

**Interfaces:**
- Produces: `useMotionJob(imageId: string | null)`, trả về `{ prompt, setPrompt, duration, setDuration, suggest(), submit(): Promise<string | null> (jobId), suggesting, submitting, error }`.
- Produces: `pollVideo(jobId, onUpdate, signal)` trong `frontend/src/services/videos.ts`. Hàm hỏi `/video-experiment/:id` mỗi 2 giây, tối đa 180 lần.

Steps:
- [ ] **Chuyển logic** gợi ý, gửi và hỏi trạng thái từ `MotionPreview` sang hook và service. Giữ nguyên copy lỗi tiếng Việt.
- [ ] **`MotionPreview`** dùng hook. Hành vi trang chi tiết không đổi.
- [ ] **Kiểm tra:** `npm run build` trong `frontend/` qua.

### Task 3: Frontend — `MotionComposer`, `MotionResult`, timeline cao hơn

**Files:**
- Create: `frontend/src/components/create/MotionComposer.tsx`
- Create: `frontend/src/components/create/MotionResult.tsx`
- Modify:
  - `frontend/src/pages/create/CreateImagePage.tsx`
  - `frontend/src/components/create/TimelineEntry.tsx`
  - `frontend/src/components/create/ThreadTimeline.tsx`
  - `frontend/src/components/create/ChatCreate.css`
  - `frontend/src/services/resources.ts` (thêm `videos?: VideoSummary[]` vào `GenerationRecord`)

Steps:
- [ ] **`MotionComposer`:**
  - Props `{ source: { imageId; prompt }; onExit(); onCreated(imageId, video) }`.
  - Gồm chip (ảnh nhỏ + 60 ký tự đầu của prompt + ✕), textarea "Mô tả chuyển động" (tối đa 1000 ký tự), nút "Gợi ý", range 0,5–5 bước 0,5, nút "Tạo ảnh động".
  - Esc và ✕ thoát, bị khóa khi `submitting`. Mount xong thì focus vào textarea.
- [ ] **`MotionResult`:**
  - Mỗi video có một thẻ.
  - `processing`: spinner + "Đang tạo ảnh động · đã chờ N giây", tự hỏi trạng thái.
  - `succeeded`: `<video controls playsInline>` lấy từ `contentUrl` + link tải MP4.
  - `failed` / `needs_review`: thông báo, không có nút gửi lại.
- [ ] **`CreateImagePage`:**
  - State `motionSource`.
  - Composer render `MotionComposer` khi có `motionSource`, ngược lại render `PromptEditor`. Prompt tạo ảnh vẫn giữ trong state.
  - Bỏ `MotionPreview` modal.
  - `onCreated` chèn video `processing` vào entry có `imageId` tương ứng, qua `timeline.replace`.
- [ ] **`TimelineEntry`:** `onMotion(imageId, prompt)`. Render `job.videos` bằng `MotionResult` dưới phần hành động.
- [ ] **CSS:**
  - Trên desktop, ẩn heading của composer (sr-only) như trên mobile.
  - Ghi chú dưới composer thu về 1 dòng (`text-overflow: ellipsis`, có `title`).
  - `.chat-entry__image`: `max-height: min(440px, 55dvh)`. Video dùng cùng quy tắc.
- [ ] **Kiểm tra:**
  - `npm run build` qua.
  - Xem tay bằng `UI_PREVIEW` ở 1440px và 375px: không tràn ngang, chip thấy rõ, Esc thoát được.
- [ ] **Commit.**
