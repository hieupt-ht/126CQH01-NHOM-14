# Ảnh động trong khung chat và timeline cao hơn — thiết kế ngắn

Ngày: 11/12/2026 · Nhánh: `feat/motion-in-chat` (từ `develop`)

## Mục đích

Trên trang `/app/create`, chủ dự án thấy:

- Timeline chat quá thấp, ảnh nào cũng phải cuộn mới xem hết.
- Nút "Tạo ảnh động" mở hộp thoại phủ kín màn hình, trông xấu và tách khỏi cuộc chat.

Mục tiêu là cuộc chat giống Claude chat: chỉ một ô nhập ở dưới, kết quả (ảnh và ảnh động) hiện ngay trong timeline.

## Mục tiêu

1. **Timeline cao hơn:**
   - Thu gọn khung nhập, để timeline chiếm phần lớn chiều cao.
   - Ảnh trong timeline tự co theo chiều cao màn hình, nên một ảnh xem trọn mà không phải cuộn.
2. **Ảnh động dùng chung khung nhập (cách A, chủ dự án đã chọn):**
   - Bấm "Tạo ảnh động" ở một ảnh thì khung nhập chuyển sang *chế độ ảnh động*.
   - Khung nhập ở chế độ này có:
     - một chip cho biết đang làm ảnh động từ ảnh nào (ảnh nhỏ + đầu prompt), kèm nút ✕ để quay về chế độ tạo ảnh;
     - ô "Mô tả chuyển động";
     - nút "Gợi ý" (Gemini);
     - thanh thời lượng 0,5–5 giây;
     - nút "Tạo ảnh động".
3. **Ảnh động hiện dưới ảnh gốc trong timeline:**
   - Khi đang tạo: thẻ tiến độ kèm số giây đã chờ.
   - Khi xong: video phát được và nút tải MP4.
   - Lỗi và cần kiểm tra: dùng cùng kiểu thông báo với lần tạo ảnh.
4. **Tải lại trang vẫn thấy ảnh động:**
   - Backend trả kèm danh sách ảnh động của từng ảnh khi tải timeline.
   - Ảnh động đang tạo dở thì tiếp tục hỏi trạng thái.

## Không làm

- **Trang chi tiết ảnh** vẫn dùng hộp thoại `MotionPreview` hiện có. Có thể đổi ở lần sau.
- **Cơ chế tạo video không đổi:** Hugging Face Wan 2.2, Gemini gợi ý, idempotency, ownership, lưu Cloudinary authenticated.
- **Không thêm** quota ngày cho video, chức năng xóa video hay dependency mới.

## Phản mục tiêu (dù chạy được vẫn coi là hỏng)

- Người dùng không nhận ra khung nhập đang ở chế độ ảnh động và tưởng mình đang tạo ảnh mới. Chế độ phải nhìn thấy rõ và thoát được bằng một nút.
- Bấm "Tạo ảnh động" nhiều lần hoặc mất mạng sinh ra nhiều video. Vẫn dùng `Idempotency-Key` và không tự gửi lại.
- Trạng thái chỉ hiện bằng màu hoặc chỉ bằng chuyển động. Phải có chữ, và phải tôn trọng `prefers-reduced-motion`.

## Các cách đã cân nhắc

| Cách | Mô tả | Đánh đổi | Kết quả |
|---|---|---|---|
| **A. Dùng chung khung nhập** | Khung nhập dưới cùng chuyển sang chế độ ảnh động; video hiện dưới ảnh gốc | Phải làm rõ chế độ; sửa `PromptEditor` và trang tạo ảnh | **Chủ dự án chọn** |
| B. Form mở ngay dưới ảnh | Form ảnh động bung ra trong timeline | Dễ làm hơn, nhưng chiếm đúng vùng timeline đang chật, càng phải cuộn | Bỏ |
| Giữ hộp thoại, chỉ làm đẹp | Giữ `MotionPreview` dạng modal | Không giải quyết việc tách khỏi cuộc chat | Bỏ |

## Thiết kế

### Backend

- **Danh sách video theo ảnh:** `video.ts` export một hàm đọc receipt theo `userId` và danh sách `imageId`. Hàm trả `id`, `imageId`, `status`, `prompt`, `durationSeconds`, `createdAt`, `contentUrl` (chỉ có khi `succeeded`).
- **Timeline kèm video:** `GET /threads/:id/generations` gắn thêm `videos: [...]` vào mỗi item có ảnh, gom trong một truy vấn cho cả trang. Khi tính năng video không bật (không có dependency `video`), trả `videos: []`.
- **Contract:** bổ sung trường `videos` vào `FRONTEND_BACKEND_CONTRACT.md`.
- **Test:** item có ảnh nhận đúng video của chính user, không lẫn video của user khác hay của ảnh khác.

### Frontend

- **Tách logic khỏi hộp thoại:** gợi ý, gửi và hỏi trạng thái được đưa ra khỏi `MotionPreview` thành hook `useMotionJob`. Hộp thoại ở trang chi tiết vẫn dùng lại hook này.
- **`CreateImagePage`:**
  - Giữ `motionSource: { imageId, prompt } | null`.
  - Khi có `motionSource`, khung nhập render `MotionComposer` thay cho phần tạo ảnh.
  - Ô prompt tạo ảnh được giữ nguyên nội dung để quay lại không mất chữ.
- **`TimelineEntry`:**
  - Nút "Tạo ảnh động" gọi `onMotion(imageId, prompt)`.
  - Dưới ảnh, render danh sách `MotionResult`: thẻ đang tạo, video, hoặc lỗi.
  - Video mới tạo được chèn ngay vào entry tương ứng, không cần tải lại trang.
- **Bố cục:**
  - Khung nhập gọn: tùy chọn (tỉ lệ, phong cách, đính kèm) gom về một hàng; dòng ghi chú dài thu thành một dòng hoặc tooltip.
  - Ảnh: `max-height: min(440px, 55dvh)`. Video dùng cùng khung và không phủ filter.
  - Màu chỉ dùng token có sẵn theo `writing-block.md`.
- **Hỗ trợ bàn phím và trợ năng:**
  - Chip chế độ có tên đọc được, nút ✕ có `aria-label`.
  - Esc thoát chế độ ảnh động (trừ khi đang gửi).
  - Bấm "Tạo ảnh động" thì focus chuyển vào ô mô tả.
  - Trạng thái được thông báo bằng `role="status"`.

## Để người làm tự quyết

- Tên component và file cụ thể.
- Chi tiết spacing, bám theo `IMPLEMENTED_UI_REFERENCE.md`.
- Cách hiển thị chip trên màn hình hẹp.

## Kiểm tra

- Backend: build và test, trong đó có test mới cho trường `videos`.
- Frontend: build; xem tay trên trình duyệt ở bề rộng desktop và mobile (dùng chế độ xem thử giao diện, không gọi dịch vụ thật).
