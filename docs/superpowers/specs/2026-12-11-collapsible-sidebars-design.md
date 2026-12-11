# Thu gọn menu chính, ẩn danh sách cuộc, cuộc con thụt vào — thiết kế ngắn

Ngày: 11/12/2026 · Nhánh: `feat/collapsible-sidebars` (từ `develop`, đã có #61)

## Mục đích

Chủ dự án muốn khu tạo ảnh có cảm giác giống thanh bên của Claude:

- Có thể thu gọn các cột bên để khung chat rộng hơn.
- Nhìn vào danh sách cuộc là biết cuộc nào được tách từ cuộc nào.

## Mục tiêu

1. **Menu chính** (`DashboardLayout`, chỉ từ 1024px trở lên):
   - Có nút thu gọn thành dải icon hẹp (cách A, chủ dự án đã chọn). Mở rộng ra thì như hiện tại.
   - Khi thu gọn:
     - chỉ còn icon các trang;
     - rê chuột hoặc focus vào icon thì hiện tên trang (tooltip);
     - logo thu về icon;
     - thẻ "Một ý tưởng…" ở dưới bị ẩn.
2. **Danh sách cuộc** trên trang Tạo ảnh (chỉ từ 768px trở lên):
   - Có nút ẩn hẳn cột này.
   - Nút mở lại nằm ở đầu khung chat, cạnh tiêu đề cuộc.
3. **Cuộc con:**
   - Cuộc có `forkedFrom.threadId` trỏ tới một cuộc đang hiển thị thì nằm thụt vào ngay dưới cuộc gốc, có đường dọc nối.
   - Cuộc gốc có nút ▸/▾ để mở hoặc đóng nhóm con.
   - Cuộc con lồng nhiều tầng thì thụt theo tầng; từ tầng 3 trở đi giữ nguyên mức thụt.
   - Cuộc gốc không có trong danh sách (đã ẩn hoặc chưa tải tới) thì cuộc con hiện như cuộc thường.
4. **Nhớ trạng thái** trên trình duyệt bằng `localStorage`, theo cách `services/theme.tsx` đang làm:
   - menu chính thu gọn hay mở;
   - danh sách cuộc ẩn hay hiện;
   - nhóm con nào đang đóng.

## Không làm

- Không đổi backend hay API.
- Trên màn hình nhỏ vẫn dùng drawer như hiện tại; nút thu gọn không xuất hiện ở đó.
- Không thêm dependency hay thư viện icon.

## Phản mục tiêu

- Không chỉ dùng màu để thể hiện trạng thái. Nút phải có `aria-label`, `aria-expanded` và focus thấy rõ.
- Thu gọn không được làm mất đường tới trang: link trong dải icon vẫn là link bình thường và vẫn có tên đọc được.
- Animation chỉ chuyển nhẹ độ rộng. Phải tôn trọng `prefers-reduced-motion` và không làm layout giật.

## Các cách đã cân nhắc

| Cách | Đánh đổi | Kết quả |
|---|---|---|
| **A. Menu chính thu thành dải icon** | Vẫn chuyển trang được ngay | **Chủ dự án chọn** |
| B. Ẩn hẳn menu chính | Rộng nhất, nhưng phải mở lại mới chuyển trang được | Bỏ |
| Danh sách cuộc thu thành dải icon | Icon không giúp phân biệt các cuộc | Bỏ: danh sách cuộc ẩn hẳn |

## Thiết kế

- **Icon mới:** thêm icon `sidebar` vào `components/ui/Icon.tsx`, gồm khung chữ nhật và một vạch dọc, cùng kiểu nét với các icon hiện có. Nút ▸/▾ dùng icon `chevron` có sẵn, xoay bằng CSS.
- **Hook `usePersistentFlag(key, fallback)`** (`hooks/usePersistentFlag.ts`):
  - Lưu giá trị true/false vào `localStorage`.
  - Nếu trình duyệt chặn storage thì vẫn chạy, chỉ là không nhớ.
- **`DashboardLayout`:**
  - Đặt class `studio-shell--rail` khi thu gọn.
  - Nút toggle nằm cạnh logo.
  - CSS đổi độ rộng sidebar và `margin-left` của workspace.
- **`ThreadSidebar`:**
  - Hàm thuần `buildThreadTree(threads)` trả về danh sách gốc, mỗi gốc kèm con. Cuộc gốc giữ thứ tự và nhóm ngày như hiện tại; con xếp theo hoạt động mới nhất.
  - Render đệ quy với `role="tree"` / `treeitem`, cùng `aria-level` và `aria-expanded`.
  - Nếu cuộc đang mở là con thì nhóm chứa nó luôn mở.
- **`CreateImagePage` / `ChatCreate.css`:** class `chat-create--threads-hidden` cho grid còn một cột. Nút toggle nằm ở đầu khung chat và ở đầu cột danh sách cuộc.

## Để người làm tự quyết

- Kích thước dải icon, khoảng 72px.
- Độ thụt mỗi tầng, khoảng 14px.
- Chi tiết tooltip, viết bằng CSS, không dùng thư viện.

## Kiểm tra

- Frontend build.
- Kiểm tra `buildThreadTree` bằng chạy tay, vì frontend không có test runner.
- Xem trên trình duyệt ở 1440px và 375px: không tràn ngang, Tab đi được qua các nút và nút có focus rõ, F5 vẫn giữ trạng thái đóng/mở.
