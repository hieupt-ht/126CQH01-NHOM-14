# Thanh bên thu gọn và cuộc con thụt vào — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Menu chính thu được thành dải icon.
- Danh sách cuộc ẩn/hiện được.
- Cuộc con nằm thụt dưới cuộc gốc và có nút mở/đóng nhóm.

**Architecture:** Chỉ sửa frontend. `usePersistentFlag` lưu trạng thái vào `localStorage`. CSS dùng class trạng thái trên shell/grid. `buildThreadTree` là hàm thuần, `ThreadSidebar` render đệ quy.

**Tech Stack:** React + Vite + TS strict, CSS token (FLUX-UI-001).

**Spec:** `docs/superpowers/specs/2026-12-11-collapsible-sidebars-design.md`

## Global Constraints

- Màu chỉ dùng token có sẵn.
- Không thêm dependency.
- Nút có `aria-label`, `aria-expanded` và focus thấy rõ.
- Tôn trọng `prefers-reduced-motion`.
- Nút thu gọn chỉ có từ ≥1024px (menu chính) và ≥768px (danh sách cuộc).

## Review Focus

- **Cuộc gốc không có trong danh sách** (đã ẩn, hoặc trang sau chưa tải): cuộc con hiện ở cấp gốc.
- **Dữ liệu `forkedFrom` tạo vòng lặp** (không nên xảy ra): không được treo trang.
- **Cuộc đang mở nằm trong một nhóm đã đóng:** nhóm phải tự mở.
- **Trình duyệt chặn `localStorage`:** vẫn dùng được, chỉ là không nhớ trạng thái.
- **Menu chính đang thu gọn mà màn hình thu nhỏ dưới 1024px:** dùng drawer như cũ, drawer hiển thị đầy đủ.

---

### Task 1: `usePersistentFlag` và icon `sidebar`

- Create: `frontend/src/hooks/usePersistentFlag.ts`, gồm `usePersistentFlag(key: string, fallback: boolean): [boolean, (value: boolean) => void]`, và `usePersistentSet(key)` để lưu danh sách id nhóm đang đóng.
- Modify: `frontend/src/components/ui/Icon.tsx`, thêm `sidebar`.
- Kiểm tra: `npm run build`.

### Task 2: Menu chính dạng dải icon

- Modify: `frontend/src/layouts/DashboardLayout.tsx` và `DashboardLayout.css`.
- Thêm class `studio-shell--rail` và nút toggle `studio-sidebar__toggle` cạnh logo, key lưu là `flux.nav.collapsed`.
- Khi thu gọn:
  - nhãn chữ được bọc trong `<span className="studio-nav__label">`, vẫn đọc được qua `aria-label`;
  - tooltip làm bằng CSS `::after` từ `data-label`;
  - ẩn `studio-sidebar__bottom` và `studio-sidebar__label`.
- Kiểm tra: build, rồi xem tay ở 1440px và 1024px.

### Task 3: Ẩn/hiện danh sách cuộc

- Modify: `frontend/src/pages/create/CreateImagePage.tsx` và `ChatCreate.css`.
- Thêm class `chat-create--threads-hidden`, key lưu là `flux.threads.hidden`.
- Nút toggle nằm ở đầu khung chat (hiện cả khi danh sách đang mở và đang ẩn) và chỉ hiện từ ≥768px.
- Kiểm tra: build, rồi xem tay.

### Task 4: Cây cuộc con

- Create: `frontend/src/components/create/threadTree.ts`:
  - `type ThreadNode = { thread: ThreadRecord; children: ThreadNode[]; latest: number }`
  - `buildThreadTree(threads: ThreadRecord[]): ThreadNode[]`
- Quy tắc cho `buildThreadTree`:
  - Cuộc gốc là cuộc có `forkedFrom.threadId` không nằm trong danh sách, hoặc chuỗi tổ tiên lặp lại chính nó.
  - `latest` là thời điểm hoạt động lớn nhất trong cả cây con.
  - Cuộc gốc và cuộc con đều xếp giảm dần theo `latest`.
- Modify: `ThreadSidebar.tsx`:
  - Nhóm ngày tính theo `latest` của cuộc gốc.
  - Render đệ quy bằng `<ul>` lồng nhau. Nút ▸/▾ có `aria-expanded` và `aria-controls`.
  - Key lưu nhóm đang đóng là `flux.threads.collapsed`.
  - Nếu cuộc đang mở nằm trong nhóm, nhóm đó luôn mở.
  - Mức thụt là `min(depth, 3) * 14px`, kèm đường dọc.
- Kiểm tra: build, chạy `buildThreadTree` bằng tay qua `tsx` với các trường hợp gốc thiếu, vòng lặp và nhiều tầng.

### Task 5: Xem tay và review

- Dùng fixture tạm (không commit) để xem ở 1440px và 375px: không tràn ngang, Tab đi qua các nút, F5 giữ trạng thái.
- Tự review toàn nhánh.
