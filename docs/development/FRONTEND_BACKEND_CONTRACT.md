> **Chốt01/11:** Cloudinary authenticated là storage MVP, không bắt buộc credential khi generation tắt và chưa cấu hình cloud. [Quyết định hiện hành](../technical-baseline/09-CLOUDINARY-DECISION.md) thay các lựa chọn provider cũ bên dưới.

> **Implementation30/10:** Endpoint/DTO/cookie/schema thực thi mới được ghi tại [08-IMPLEMENTATION-STATUS](../technical-baseline/08-IMPLEMENTATION-STATUS.md). Đọc08 trước các proposal/lịch sử bên dưới.

> **Cập nhật 30/10/2026:** Đọc [baseline kỹ thuật mới](../technical-baseline/README.md) trước. Các lựa chọn Gemini/local làm storage cuối trong nội dung bên dưới là lịch sử và đã được thay bởi hướng FLUX/cloud. API/schema tương thích vẫn được giữ; Azure Blob private đã chốt, có adapter/migration để đổi Cloudinary theo baseline07. Không dùng đề xuất cũ để tự bật dịch vụ hoặc sửa code.

# Frontend/Backend Contract

## Cuộc tạo ảnh (threads) — 10/12/2026 (CONFIRMED)

Chủ dự án cho phép mở trước nghiệm thu. Contract đầy đủ: [api-contract](../backend/api-contract.md) mục "Cuộc tạo ảnh (threads)".

- `GET /threads?cursor=&limit=` → `{ items: ThreadDto[], nextCursor }`, mới hoạt động lên đầu. `GET /threads/:id` → `ThreadDto`. `GET /threads/:id/generations?cursor=&limit=` → job DTO + `imageDeleted`, mới nhất trước (FE đảo để hiển thị). Mỗi item có thêm `videos: VideoSummary[]` (ảnh động của ảnh đó, cũ trước; `{ id, imageId, status, prompt, durationSeconds, createdAt, contentUrl }`, `contentUrl` chỉ có khi `succeeded`, `temporary` hiển thị là `needs_review`); luôn `[]` khi tính năng video tắt hoặc ảnh đã xóa.
- `PATCH /threads/:id` `{ title }` (1–120) → `ThreadDto`. `DELETE /threads/:id` → 204, ẩn cuộc; job/ảnh vẫn ở Lịch sử/Thư viện, job đang chạy vẫn hoàn tất.
- `POST /threads/:id/fork` `{ generationId }` → 201 `ThreadDto` mới, bắt đầu từ ảnh của job thành công đó. Không tạo job, không trừ lượt. Bấm hai lần tạo hai cuộc nhánh; FE khóa nút khi chờ.
- `POST /generations` thêm `threadId` tùy chọn (JSON hoặc field multipart). Không có → tạo cuộc mới; response 202 luôn có `threadId`. Có → nối tiếp cuộc đó; nếu cuộc đã có ảnh, server tự dùng ảnh gần nhất làm ảnh tham chiếu đầu tiên (`continuedFromImageId`), FE chỉ được đính kèm thêm tối đa 3 ảnh.
- `ThreadDto`: `{ id, title, createdAt, lastActivityAt, activeGenerationId, seedImageId, forkedFrom: { threadId, title? } | null, coverImageUrl }`. Job DTO thêm `threadId` (null với job cũ hoặc cuộc đã ẩn) và `continuedFromImageId`.
- Lỗi: `404 NOT_FOUND` (cuộc không thuộc user, đã ẩn, sai dạng), `409 THREAD_BUSY` (cuộc này có job chưa xong; cuộc khác vẫn gửi được), `409 TOO_MANY_ACTIVE_GENERATIONS` (tối đa 3 job chưa xong/user; giữ nguyên prompt), `409 GENERATION_IN_PROGRESS` (cooldown 3 giây), `503 CONTINUATION_IMAGE_UNAVAILABLE` (chưa trừ lượt, thử lại).
- Mở lại trang: lấy `activeGenerationId` của cuộc để poll `GET /generations/:id` tiếp, không tạo job mới.


## Ảnh tham chiếu trong trình soạn mô tả — 08/11/2026 (CONFIRMED)

- **CONFIRMED theo yêu cầu chủ dự án 09/11/2026:** Composer tại `/app/create` và `/app` cho phép chọn nhiều ảnh cùng lúc hoặc dán ảnh PNG/JPEG/WebP, tối đa4 ảnh (giới hạn provider đã xác minh), 10 MiB mỗi ảnh, ảnh tĩnh tối đa4096px mỗi cạnh. FE preview bằng object URL và thu hồi URL khi bỏ/thay ảnh.
- POST `/api/v1/generations` không ảnh tiếp tục nhận JSON `{prompt,aspectRatio?,style?}`. Có ảnh thì nhận `multipart/form-data`: `prompt`, `aspectRatio`, `style`, lặp `referenceImageSha256` (mỗi ảnh một SHA-256 bytes gốc) và lặp `referenceImage` (binary theo cùng thứ tự). Cả hai dùng cùng `Idempotency-Key`, session, Origin, CSRF, quota và giới hạn một job đang chạy. *(Đã thay bởi mục "Cuộc tạo ảnh (threads)" ở trên: giới hạn hiện là một job chưa xong mỗi cuộc và tối đa 3 job chưa xong mỗi user.)*
- Retry sau khi reload có thể gửi JSON kèm `referenceImageSha256` (mảng theo thứ tự) nhưng không có bytes: nếu job cùng key/hash đã tồn tại, trả lại cùng DTO; nếu chưa tồn tại, trả400 `REFERENCE_IMAGE_REQUIRED` để người dùng chọn/dán lại đúng bộ ảnh theo đúng thứ tự. Hash được tính phía FE chỉ để nhận diện intent; BE luôn băm bytes và xác minh lại.
- BE xác thực signature/decoded image, MIME, số trang và kích thước; xoay theo orientation, bỏ metadata, chuẩn hóa PNG <=511×511 để đáp ứng model. Không lưu ảnh trong MongoDB/Cloudinary hoặc thư viện; file tạm được lưu mode0600 trong checkpoint dir dùng cho worker, tên dẫn xuất từ ObjectId server và xóa sau khi output inference được checkpoint, hoặc khi job terminal trước đó. History DTO chỉ thêm `usedReferenceImage`.
- Từ Tổng quan, composer gửi cùng contract và Idempotency-Key như trang Tạo ảnh; Enter gửi yêu cầu, Shift+Enter xuống dòng. Khi nhận HTTP 202, frontend chuyển đến `/app/create?job=<id>` để theo dõi cùng job. Không tạo luồng chat nhiều lượt. *(Đã thay bởi mục "Cuộc tạo ảnh (threads)": cuộc tạo ảnh nhiều lượt đã được phép; `?job=<id>` chỉ còn là đường dẫn tương thích, trang Tạo ảnh mở cuộc chứa job đó tại `/app/create/<threadId>`.)*
- Có ảnh: backend chọn `@cf/black-forest-labs/flux-2-klein-4b` và multipart `input_image_0` đến `input_image_3`; không ảnh tiếp tục `@cf/black-forest-labs/flux-1-schnell`. Frontend không chọn model. Model mới chưa được gọi live trong thay đổi này.
- UI phải thông báo ảnh và prompt được gửi đến Cloudflare. Tác vụ vẫn là một lượt, một ảnh kết quả; không tạo hội thoại nhiều lượt, không gọi AI lúc chọn/dán ảnh. *(Phần "không tạo hội thoại nhiều lượt" đã được thay bởi mục "Cuộc tạo ảnh (threads)"; mỗi lần gửi vẫn tạo đúng một ảnh.)*

Tài liệu model: [FLUX.2 Klein 4B on Workers AI](https://developers.cloudflare.com/changelog/post/2026-01-15-flux-2-klein-4b-workers-ai/). Giá/usage: [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/). Hạn mức tài khoản cần xem trong Cloudflare dashboard; không tự bật billing.

## Bảo vệ nghĩa prompt trong M2M100 — 04/11/2026 (CONFIRMED)

Chủ dự án chọn giữ M2M100 sau khi dữ liệu thật cho thấy trâu→beetle và thổi sáo→
blasting. Bổ sung glossary thuật ngữ thị giác theo từ/cụm, không ghép sẵn toàn bộ
prompt ví dụ. Trước cùng một call M2M100, các cụm áp dụng được thay bằng mã tạm;
sau dịch yêu cầu mỗi mã còn đúng1 lần rồi khôi phục English. Có kiểm tra ranh giới
Unicode/NFC, ưu tiên cụm dài và phân biệt từ sáo đứng riêng với động tác thổi sáo.
Nhóm hiện có: trâu/cưỡi trâu, thổi sáo, ruộng lúa, bướm phát sáng, màu phát sáng,
nền đêm và xích lô/đạp xích lô. **CONFIRMED 11/12/2026**, revision `visual-terms-v5`
bổ sung Santa Claus, tuần lộc/đàn tuần lộc và cách cưỡi, rùa, bay giữa trời và
thả quà xuống. Sau khi job thật dịch “một trái dâu” thành “a bride”, bảo vệ thêm
cụm quả/trái dâu và số lượng “một”: `one berry`; dâu tây chín đỏ là `one ripe red
strawberry`, dâu tằm là `mulberry`. Không suy diễn từ “dâu” đứng riêng hoặc đổi
“cô dâu” thành quả. Một lượt kiểm thử local vẫn dịch thành “Created by one
berry”: đủ token nhưng đổi vai trò quả thành tác giả. Với mô tả được hiểu trọn
vẹn chỉ gồm một quả dâu (có thể có tiền tố yêu cầu tạo ảnh và “ở giữa khung hình”),
sau kiểm tra token, dựng câu mô tả chủ thể từ các cụm đã bảo vệ: `An image of one
berry.` hoặc `An image of one ripe red strawberry centered in the frame.`. Không
rút gọn mô tả có thêm mệnh đề, hành động, chủ thể, phủ định, chữ trong ảnh hoặc
chi tiết chưa biết; giữ bản dịch đầy đủ của những mô tả đó. Vẫn chỉ một call dịch.
Cụm phủ định được bảo vệ khi có thuật ngữ cảnh áp dụng. Giới hạn64 cụm
được bảo vệ/request là giới hạn ứng dụng để chặn phình dữ liệu, không phải giới
hạn của nhà cung cấp. Prompt không khớp nhóm cảnh giữ luồng provider nguyên văn.

Thiếu/lặp/sai mã trả422 `PROMPT_TRANSLATION_INCOMPLETE` trước job/quota; FE hiện
có xử lý4xx để xóa pending key, giữ nội dung và cho chỉnh sửa. Không âm thầm gửi
bản dịch lỗi đến FLUX. Không thêm call dịch/inference, đổi model hoặc retry AI.
`originalPrompt`/fingerprint giữ nguyên; `submittedPrompt` chỉ lưu text đã khôi
phục và phong cách, kiểm tra tổng2048 như cũ. Thêm model/revision trong settings
promptTranslation hiện có để đối chiếu; không thêm schema/collection/migration.

Đây là bảo vệ từ vựng hữu hạn, không phải kiểm chứng toàn bộ ngữ nghĩa. Chi tiết
ngoài glossary, câu mơ hồ và khả năng model giữ mã vẫn cần đối chiếu thật. Input
có mã dài hơn có thể tăng usage dù số call không tăng. Các ảnh/job cũ không tự
tạo lại; muốn kiểm tra bản sửa phải chủ động tạo intent mới.

**CONFIRMED 12/12/2026 — `visual-terms-v6`:** theo đối chiếu các ca ảnh thật
04/05/07/09/10, bảo vệ thêm cụm `nơ bạc` → `silver ribbon bow`, `chậu mai vàng`
→ `a pot of yellow apricot blossoms` (giữ `one` khi có `một`), `gạc phân nhánh`
→ `branching antlers`; cùng các cụm rõ nghĩa về cưỡi một tuần lộc, góc rộng,
nhà nhỏ/bên lối đi/toàn bộ nhà và lối đi/sân vắng người, cận cảnh một hộp xanh,
hai quả táo và tham chiếu táo xanh bên trái/táo đỏ bên phải, một chìa khóa đồng,
ánh sáng kỳ ảo dịu. Không ánh xạ từ mơ hồ đứng riêng `bạc`, `mai`, `gạc`, `đồng`.
Giữ nguyên preset, model, luồng tham chiếu và các prompt/ảnh đã lưu. Đây vẫn là
bảo vệ cụm từ, không bảo đảm hình ảnh đúng số lượng hoặc toàn bộ bản dịch đúng;
ca Santa/chìa bị nhân đôi phải tiếp tục chấm trên ảnh thật.

**CONFIRMED cùng ngày — `visual-terms-v7`:** sau lượt kiểm tra lại ca04,
M2M100 đặt `has branching antlers` sau mệnh đề Santa cưỡi tuần lộc, còn ảnh có
gạc trên đầu Santa. Bảo vệ liền cụm `cưỡi trên lưng một con tuần lộc có gạc
phân nhánh` → `riding on the back of one reindeer with branching antlers` để
không tách quan hệ động tác–con vật–gạc. Đây là sửa dịch, chưa phải bằng chứng
ảnh thật đạt; không tự gửi thêm lượt kiểm tra sau lần đã được phép.

**CONFIRMED cùng ngày — `visual-terms-v8`:** ca09 kiểm tra lại đã giữ hai quả và
vị trí trái/phải, nhưng M2M100 dịch `lá thu mờ ở hậu cảnh` thành `Blade blurred
in the background`. Bảo vệ cụm này thành `blurred autumn leaves in the background`.
Không thay preset; không coi bảo vệ chữ là bằng chứng màu quả trong ảnh đã đạt.

**CONFIRMED 12/12/2026 — `visual-terms-v9`:** điều tra ca05 không có raw response
lịch sử của lần bị chặn, nên chưa biết mã nào đã mất ở lần đó. Một lần dịch
riêng v8 giữ đủ cả6 mã nhưng dịch `cạnh cửa` thành `side door`. Khóa liền cụm
`một chậu mai vàng cạnh cửa` và `thấy toàn bộ ngôi nhà và lối đi`, giữ nguyên
kiểm tra đủ/đúng/một lần mọi mã. Thêm chẩn đoán nội bộ chỉ gồm chỉ số mã thiếu,
lặp, số mã ngoài danh sách và cờ mã chưa phục hồi; HTTP vẫn chỉ trả code/message
an toàn. Log không có prompt, mã tạm hoặc raw response. Ca04 khóa cả cụm bay
trên trời cùng đàn tuần lộc và hành động thả hộp quà xuống. Không sửa preset
hoặc câu gốc, không thêm người/đổi số lượng, không retry AI hoặc vá mã mất bằng
cách nối cụm thiếu vào cuối prompt. Mô phỏng replay phản hồi dịch quan sát mới
và các ca cố tình bỏ mã được ghi nhãn riêng, không coi là phản hồi lịch sử đã mất.

**CONFIRMED 12/12/2026 — `visual-terms-v13`:** theo đối chiếu ảnh được chủ dự án
cho phép, giữ mệnh đề gạc gắn với đầu tuần lộc (`whose head has branching
antlers`), diễn đạt trạng thái quà đã rời tay và đang rơi tự do. Cụm có chỉ rõ
`bằng dây` vẫn là hạ quà bằng dây. Giữ nghĩa sân bằng `yard`, không thu hẹp
thành sân kín `courtyard`; cây mai cạnh cửa được dịch là một cây mai vàng trong
chậu (`one potted yellow-flowering apricot plant beside the door`). Bảo vệ rõ
góc toàn cảnh và toàn bộ nhà/lối đi. Các cụm vẫn hữu hạn, không thay cả prompt.

Preset Tết được rút gọn thành sắc thái Tết và trang trí đỏ/vàng phụ, giữ chủ thể,
số lượng, hành động và camera, chỉ thêm người khi được yêu cầu. Không áp đặt
cảnh hiên/cửa hoặc danh sách đạo cụ lên mọi mô tả. Khi một chỉ dẫn khẳng định
đồng thời yêu cầu góc rộng và toàn bộ chủ thể hiện trong khung, bổ sung một lần
chỉ dẫn giữ khoảng trống quanh chủ thể, chi tiết phụ ở cùng khoảng cách máy ảnh.
Cơ chế bố cục dùng câu chỉ dẫn, không có nội dung nhà/Santa/prompt QA cố định;
không áp cho cận cảnh/macro, chữ trong ngoặc kép hoặc phủ định góc rộng/toàn bộ
chủ thể hiện rõ. Tổng prompt vẫn chịu giới hạn2048. Không đổi model/steps,
tham chiếu, quota, idempotency hoặc dữ liệu job cũ; không tự retry provider.

## Hồ sơ và avatar — 04/11/2026 (CONFIRMED)

Theo yêu cầu chủ dự án: tất cả trang đăng nhập dùng cụm tài khoản căn phải trong
layout chung; hoàn thiện sửa tên và **chỉ thêm thay avatar**, không đổi email.
`PATCH /users/me` vẫn chỉ nhận `{displayName}` trim1–80. Sau lưu tên/avatar,
header đọc lại `/auth/me` và đồng bộ ngay; initials dùng cùng quy tắc đầu/cuối.

- `PUT /api/v1/users/me/avatar`: body bytes ảnh, Content-Type image/png,
  image/jpeg hoặc image/webp; tối đa2MiB, ảnh tĩnh, mỗi cạnh tối đa4096px.
  Session + Origin + CSRF bắt buộc. Backend kiểm tra decoded format khớp MIME,
  chuẩn hóa orientation, bỏ metadata, resize trong256x256, lưu WebP authenticated.
  Không nhận publicId/userId/URL từ client; tối đa10 lần upload/15 phút/tài khoản
  trên mỗi tiến trình backend. File sai400/415, quá dung lượng413, quá nhanh429.
- Trả200 `{success:true,data:{user}}`. User DTO register/login/me/PATCH/upload
  bổ sung `avatarUrl: string|null` là đường dẫn backend có revision, không trả
  storage key, credential hay signed URL. User cũ thiếu avatar đọc thành null.
- `GET /api/v1/users/me/avatar?v=<revision>` chỉ đọc avatar của session hiện tại;
  không có avatar404, kho lỗi503. Trả image/webp, Content-Length và inline,
  Cache-Control private/no-store, nosniff. Revision chỉ đổi URL cache, không dùng
  để chọn owner hoặc đọc avatar lịch sử.
- Metadata nằm trong users.avatar; ảnh ở Cloudinary namespace avatars/owner/
  server-random-id/original. Thay ảnh dùng compare-and-swap revision để tránh
  ghi đè đồng thời; conflict409, đọc lại DB khi mất acknowledgement, không xóa
  ảnh có thể đã trở thành avatar hiện tại. Không tạo generation/image/quota.
- Ảnh cũ vào users.avatarPendingDeletion cùng atomic update. Cleanup thử tối đa3
  entry trước/sau upload; lỗi giữ entry để thử ở upload tiếp theo. Tồn từ20 entry
  thì dừng upload nếu chưa dọn được. Không thêm lịch cleanup nền. Kết quả cloud/DB
  không xác định có thể để lại object private cần đối soát, ưu tiên tránh xóa nhầm.
- UI chọn ảnh có preview local, nút Lưu/Hủy riêng; không upload khi chỉ chọn file.
  Loading/error/success, giữ file khi lỗi và initials fallback. Email chỉ đọc;
  không thêm workflow xác minh email/mật khẩu hoặc dependency.

## Thiết lập tạo ảnh và giao diện — 04/11/2026 (CONFIRMED)

Chủ dự án yêu cầu chế độ sáng/tối, khung hình và chủ đề theo ảnh mẫu; bỏ control
số lượng ảnh. Một lượt vẫn tạo một ảnh. Đây là phạm vi bổ sung theo yêu cầu trực
tiếp, thay phần hoãn các control này trong tài liệu cũ.

- `POST /api/v1/generations` nhận `{prompt, aspectRatio?, style?}`. Tỷ lệ:
  `auto` (mặc định), `1:1`, `16:9`, `9:16`, `4:3`, `3:4`. Chủ đề/phong cách:
  `none` (mặc định), `watercolor`, `cinematic`, `photographic`, `illustration`, `anime`,
  `oil-painting`, `3d`, `comic`, `winter`, `christmas`, `tet`, `spring`, `summer`,
  `autumn`, `fairytale`, `space`. **CONFIRMED 11/12/2026:** một bộ chọn Phong cách
  gồm 16 thẻ và radio `none`, chỉ chọn một giá trị. Tám lựa chọn theo mùa/lễ hội/bối cảnh
  được gửi trong `style`; frontend giữ nguyên prompt người dùng. Backend thêm chỉ dẫn
  tiếng Anh vào `submittedPrompt` đúng một lần, sau dịch và trước kiểm tra độ dài/quota.
  Record cũ và payload không có style tiếp tục dùng mặc định hiện có.
  Preset Tết đặt mô tả sau dịch trước chỉ dẫn trang trí, giữ chủ thể/số lượng/góc
  nhìn theo mô tả. Chỉ thêm người khi được yêu cầu; cảnh ngoại thất dùng chậu
  mai/đào và vài món trang trí nhỏ quanh cửa. Không tự áp bố cục chân dung hoặc
  sum họp. Bản dịch lịch sử có thể lệch nghĩa; đổi preset không sửa job đã lưu.
  Preset Mùa xuân cũng đặt mô tả trước chỉ dẫn; thêm màu sắc/ánh sáng mùa xuân,
  chỉ dùng hoa/lá nếu phù hợp địa điểm. Giữ cảnh bay trên trời và cách cưỡi theo
  mô tả. Thẻ minh họa chỉ chọn `style`, không được gửi như ảnh tham chiếu.
  **CONFIRMED 11/12/2026:** sau ca quả dâu/Mùa hè lúc21:57:44, Mùa hè cũng đặt
  mô tả trước chỉ dẫn; chỉ thêm ánh nắng ấm và màu mùa hè, giữ chủ thể rõ và
  chiếm trọng tâm cùng số lượng/hành động/góc nhìn. Bỏ chỉ dẫn áp cây xanh/trời
  xanh thành một phong cảnh khi mô tả không yêu cầu. Không sửa prompt job cũ.
  **Lịch sử CONFIRMED 07/11/2026:** chủ dự án bổ sung Sơn dầu,
  3D, Truyện tranh và chuyển bộ chọn xuống dưới ô mô tả: 8 thẻ có ảnh minh họa,
  desktop 4 cột × 2 hàng, mobile 2 cột; `none` là radio riêng. Ảnh thẻ là reference/demo,
  không phải kết quả prompt. Chọn thẻ không gọi API; style vẫn đi trong payload hiện có,
  khôi phục/khóa cùng pending request và job. Ba preset mới thêm chỉ dẫn tiếng Anh
  tương ứng trên backend trước kiểm tra độ dài/quota, không đổi model hoặc thêm inference.
  Cập nhật UI tiếp theo cùng ngày: bảng phong cách/khung hình mở từ thanh công cụ
  cạnh Ví dụ; phong cách hiện thành thẻ ảnh trong khung nhập, không sửa prompt gốc.
  Một CTA Tạo ảnh chuyển về thanh này, bộ đếm lên góc trên; không đổi payload API.
  Theo ảnh mẫu cập nhật, bảng phong cách là vùng mở rộng phía trên khung nhập,
  đẩy bố cục thay vì overlay textarea, giữ mở trong lúc chọn/gõ. Đây chỉ là thay
  đổi bố cục/focus; không phát sinh request khi chọn hoặc nhập.
  Field lạ, enum sai và số lượng ảnh đều bị từ chối400.
- Job DTO trả `aspectRatio` và `style`; record cũ thiếu settings tương ứng đọc
  thành `auto`/`none`. Lưu lựa chọn trong `generations.settings` hiện có, không
  thêm collection/migration. `originalPrompt` giữ nguyên; chỉ dẫn phong cách
  được backend thêm vào `submittedPrompt`, kiểm tra tổng độ dài2048 trước quota.
- Fingerprint gồm prompt+tỷ lệ+style khi có lựa chọn khác mặc định; cùng key đổi
  lựa chọn trả409. Request cũ/giá trị mặc định giữ fingerprint nguyên văn cũ.
  FE giữ key và toàn bộ payload trong sessionStorage khi chưa rõ kết quả, khóa
  lựa chọn trong lúc gửi/active/chờ kiểm tra lại và khôi phục lựa chọn từ job DTO.
- Theo lựa chọn trực tiếp của chủ dự án, **giữ toàn bộ ảnh, thêm viền trắng**:
  FLUX không nhận tham số kích thước chưa được tài liệu hóa. Worker giữ checkpoint
  bytes gốc; mỗi lần saving tạo canvas PNG đúng tỷ lệ bằng extend, không crop,
  stretch hoặc phóng to pixel gốc. Giữ giới hạn4096px/10MiB, lưu metadata/integrity
  theo file cuối; retry saving không thêm inference. `auto` giữ nguyên bytes.
- Light/dark dùng preference localStorage `flux.theme`, mặc định dark, không gọi
  API, không thay màu artwork; light palette tập trung trong token root theo yêu
  cầu này. Không đổi `writing-block.md` hoặc token dark gốc.

Giới hạn: chủ đề là chỉ dẫn văn bản, không bảo đảm model bám100%; tỷ lệ là khung
có viền sau xử lý, không phải ảnh được FLUX render trực tiếp ở kích thước đó.
Máy đang chạy cần restart backend để nhận contract mới; không tự commit/push.

## Hạn mức cá nhân — 04/11/2026 (CONFIRMED)

Theo yêu cầu chủ dự án, `DAILY_USER_LIMIT` mặc định20 lượt/người/ngày UTC.
`DAILY_APP_LIMIT` giữ20 lượt/ngày cho toàn ứng dụng, không phải20 lượt dành
riêng cho từng người. Backend kiểm tra cả hai; quota đã dùng hôm nay giữ nguyên,
không reset hoặc hoàn lượt. Giá trị môi trường có thể ghi đè các mặc định này.

## Backend Sơn dầu, 3D, Truyện tranh — 08/11/2026 (CONFIRMED)

> **CONFIRMED — backend preset 08/11/2026:** `oil-painting`, `3d`, `comic`
> sử dụng cùng luồng `{prompt, style, aspectRatio}` đã chốt, không phải model hoặc
> endpoint riêng. Chỉ dẫn phong cách được ghép **sau bản dịch**, áp dụng cho toàn
> cảnh và giữ chủ thể/hành động/bố cục/chữ được yêu cầu. Sơn dầu dùng chất liệu
> canvas, pigment/impasto; 3D dùng hình khối có chiều sâu, vật liệu/ánh sáng/bóng
> tiếp xúc; Truyện tranh dùng nét mực, mảng màu và halftone. Preset Truyện tranh
> không cấm chữ/bong bóng thoại được người dùng yêu cầu và không tự ép bố cục panel.
> Tổng submittedPrompt tối đa 2048 UTF-16 được kiểm tra trước transaction/quota;
> lỗi dịch/ghép quá dài không tạo job. originalPrompt/fingerprint không bị rewrite.
> Job/history DTO giữ `style`/`aspectRatio`; replay giữ submittedPrompt đã lưu,
> không dịch/ghép/gọi AI lại. Cùng key đổi prompt/style/tỷ lệ trả409 như trước.
> Saving retry dùng checkpoint gốc, không render/dịch lại. Đây là contract/pipeline
> backend; không cam kết FLUX bám chất liệu hoặc chữ 100% khi chưa thử ảnh thật.

**CONFIRMED — sửa Sơn dầu 08/11:** khi `style=oil-painting`, chất liệu Sơn dầu
được ưu tiên cho cách render. Theo phản hồi và ảnh mẫu tiếp theo, chỉ trong bản
gửi model, thay các clause medium đứng riêng như `anime portraits`, `anime style`,
`chân dung anime` bằng nhãn Sơn dầu tương ứng. Không áp dụng cho chữ trong quote,
câu phủ định, địa điểm hoặc thiết kế chủ thể như `anime character`. Đây là tập
clause hữu hạn, không phải bộ rewrite toàn cảnh. Prompt gốc/fingerprint giữ nguyên;
chỉ dẫn impasto/canvas/vệt cọ lớn ghép trước scene, nhắc lại sau scene, không tự
chèn chủ thể/màu/cảnh từ ảnh mẫu. Kiểm tra
2048 UTF-16 bao gồm cả hai phần chỉ dẫn, trước quota; helper không ghép lặp khi
áp dụng lại. `none`, các preset khác và submittedPrompt của job đã nhận không đổi.
Job cũ/replay vẫn dùng prompt đã lưu; cần một yêu cầu tạo mới để dùng chỉ dẫn mới.

## Prompt tiếng Việt — thử nghiệm local 04/11/2026 (CONFIRMED)

Theo yêu cầu của chủ dự án, Docker Compose local luôn bật bản dịch cho nhóm,
kể cả khi `.env` cũ có `PROMPT_TRANSLATION_ENABLED=false`. Backend chạy trực tiếp
vẫn mặc định tắt và production vẫn bị chặn. API vẫn nhận `{prompt}` và trả prompt
gốc; không đổi endpoint/DTO/schema. Khi bật, text có dấu Việt (cả NFC/NFD)
được dịch bằng M2M100 trước transaction tạo job, lưu nguyên văn `originalPrompt`
và lưu bản dịch ở `submittedPrompt`; worker chỉ gửi trường sau cho FLUX.
Nhận diện dùng bản sao NFC, không thay nội dung gốc hoặc fingerprint.
Tiếng Anh giữ nguyên; tiếng Việt không dấu chưa được nhận diện đáng tin cậy.
Lỗi dịch trả502 `GENERATION_FAILED`, bản dịch quá2048 UTF-16 trả400
`INVALID_PROMPT`, chưa tạo job/trừ quota; không fallback âm thầm sang prompt gốc.
Replay dùng original fingerprint, không dịch hoặc inference lại job đã có.
Hai request đồng thời trước khi lưu job vẫn có thể gọi dịch trùng (giới hạn
prototype hiện có); transaction giữ một job/một quota reservation.
Triển khai production và đánh giá ảnh/usage ở #25 vẫn **OPEN QUESTION**.

**CONFIRMED — bổ sung cùng ngày:** bản dịch thật của lần tạo người dùng báo
đã mất đoạn màu nước. Adapter bảo vệ các chỉ dẫn màu nước khẳng định, rõ ràng:
nếu thiếu watercolor/watercolour trong bản dịch, thêm `Watercolor painting.` ở đầu.
Mệnh đề có phủ định, dấu trích dẫn hoặc lựa chọn/điều kiện mơ hồ không được suy diễn
thành yêu cầu màu nước. Không thêm texture/ánh sáng/chủ thể hoặc gọi AI thêm.
`submittedPrompt` chứa chính xác bản sau bảo vệ, kiểm tra2048 sau khi bổ sung;
`originalPrompt`/fingerprint/replay/history không thay đổi. Đây là bộ bảo vệ hẹp,
không nhận diện mọi cách diễn đạt/phong cách, không bảo đảm ngữ nghĩa bản dịch khác.

**CONFIRMED — cập nhật theo ảnh mẫu do chủ dự án gửi:** chỉ dẫn màu nước nay
được diễn đạt bằng nét cọ, màu loang trong, cạnh mềm, vân giấy và khoảng giấy trắng
trong tiền tố `Hand-painted watercolor illustration ...`. Áp dụng cho yêu cầu màu
nước rõ ràng kể cả khi bản dịch đã có từ watercolor; vẫn giữ nguyên nội dung
bản dịch phía sau. Đây là đặc điểm phong cách được yêu cầu thêm qua ảnh mẫu,
không tự thêm chủ thể/bố cục từ ảnh hoặc xử lý ảnh tham chiếu qua provider.
Giới hạn2048 kiểm tra trên toàn bộ prompt cuối; không tăng số call/model/steps.

## Tên hiển thị người dùng — D2, 02/11/2026 (CONFIRMED)

`displayName` là field hiện hành xuyên suốt MongoDB, request/response API và frontend.
Register gửi `{displayName,email,password}`; login/me/register/profile update trả
`data.user.displayName`; `PATCH /api/v1/users/me` gửi `{displayName}` trim1–80 ký tự.
`users.name` trong PRD cũ chỉ là tên lịch sử của cùng khái niệm, không phải alias API.
Không đổi tên biến form nội bộ `fullName` nếu payload đã map đúng sang `displayName`.
Xem [ánh xạ PRD–schema–API–FE và bằng chứng code](../backend/database-design.md#user-display-name-contract).
Task D2 chỉ cập nhật tài liệu, không đổi schema hoặc migrate database.

## Library/Detail/History — hiện hành 02/11/2026 (CONFIRMED)

Theo [phân công cập nhật #17](https://github.com/hieupt-ht/126CQH01-NHOM-14/issues/17#issuecomment-6560294331)
và [baseline08](../technical-baseline/08-IMPLEMENTATION-STATUS.md), phần dưới đây ưu tiên hơn các bảng proposal cũ:

- `GET /api/v1/images` và `/generations`: `{items,nextCursor}`, default20/max50,
  thứ tự giảm dần `(createdAt,_id)`. Cursor là base64url canonical của `{date,id}`;
  truyền cursor rỗng/sai encoding/sai cấu trúc trả400 `INVALID_CURSOR`.
- Image list DTO giữ các trường baseline08, bổ sung `model` từ generation cùng owner
  để card hiển thị model thật; chuỗi rỗng nếu tham chiếu không còn hợp lệ. Không copy model vào schema ảnh.
- Detail trả DTO ảnh cùng `prompt`/`model`. PATCH trả 200 kèm DTO ảnh; `title` được trim và có độ dài 1–120 ký tự.
  Ô tìm kiếm Tổng quan dùng `GET /images?search=&limit=5` để tìm ảnh đã lưu của chủ phiên theo tên hoặc mô tả gốc. Lọc trước khi phân trang. Thư viện lọc `favorite=true` trước phân trang. PATCH nhận `title`, `isFavorite` hoặc cả hai.
- DELETE trả204 sau soft-delete, `storageDeletionStatus=pending`; không khẳng định cloud đã xóa,
  không hoàn quota, giữ generation. History list/detail có `imageDeleted`.
- `/images/:id/content` và `/download` đã CONFIRMED; stream sau auth/owner check,
  `Content-Type=image/{png|jpeg|webp}`, `Content-Length` theo bytes metadata,
  `Cache-Control: private, no-store`, `nosniff`, disposition inline/attachment.
  Lỗi mở file trả503 `STORAGE_UNAVAILABLE`; stream lỗi giữa chừng bị ngắt để browser nhận lỗi tải.
- Missing/not-owned cùng404 cho detail, content, download, PATCH, DELETE và job detail.
- FE lưu cursor/back stack/vị trí qua query của route danh sách; `returnTo` chỉ nhận
  `/app/library` hoặc `/app/history`. `/app/history?job=<id>` mở drawer lần tạo,
  không tạo job. Polling dừng khi terminal/rời trang/lỗi; tải lại trạng thái chỉ GET.

Kiểm thử và giới hạn: [bàn giao C/D](TASK_C_D_LIBRARY_HISTORY_HANDOFF.md).

This is the frontend/backend coordination contract for implementation. The current auth decision (01/11/2026) is HS256 JWT in an HttpOnly cookie with MongoDB session revocation. The frontend continues to use `credentials: include`; it must not store or decode auth tokens. Cloudflare FLUX and Cloudinary authenticated storage remain current providers. Older Gemini/local storage text is historical where it conflicts with the latest baseline.

## Application endpoint map

The existing endpoints retain Issue #1/PRD semantics under the confirmed `/api/v1` prefix. The private inline content route is a **PROPOSAL** to give Library/Detail a private image URL and must be confirmed before frontend implementation.

| Method | Endpoint | Scope |
|---|---|---|
| POST | `/api/v1/auth/register` | P0 |
| POST | `/api/v1/auth/login` | P0. Trả `welcome: true` đúng một lần cho tài khoản mới để mở Khám phá FLUX Studio tại Tổng quan. |
| POST | `/api/v1/auth/logout` | P0 |
| GET | `/api/v1/auth/me` | P0 |
| GET | `/api/v1/auth/csrf` | P0 cookie-CSRF bootstrap |
| POST | `/api/v1/generations` | P0; requires `Idempotency-Key` |
| GET | `/api/v1/generations/:id` | P0 |
| GET | `/api/v1/generations` | P0 history |
| GET | `/api/v1/images` | P0 library |
| GET/PATCH/DELETE | `/api/v1/images/:id` | Image management and favorites |
| GET | `/api/v1/images/:id/content` | P0 **PROPOSAL** private inline image content |
| GET | `/api/v1/images/:id/download` | P0 |
| GET | `/api/v1/usage/me` | P0 usage |
| PATCH | `/api/v1/users/me` | P1 |
| GET | `/api/v1/stats/me` | P1 |

## Request and response rules

Text-only generation request is `{ "prompt": "..." }`; a reference-image generation uses the multipart contract above. Frontend does not send provider keys, arbitrary model/steps/count or userId. A newly accepted request returns HTTP `202` with `{ "success": true, "data": { "id": "...", "status": "queued" } }`.

Errors use `{ "success": false, "error": { "code": "...", "message": "..." } }`. Known codes include `INVALID_PROMPT`, `UNAUTHENTICATED`, `NOT_FOUND`, `DAILY_LIMIT_REACHED`, `GENERATION_IN_PROGRESS`, `PROVIDER_QUOTA_EXCEEDED`, `GENERATION_FAILED`, `RESULT_UNCERTAIN` and `STORAGE_FAILED`.

Use HTTP 400 for invalid data, 401 unauthenticated, 404 missing/not-owned resources, 409 request conflict, and 429 quota/rate limits. A `200` response must not imply that an asynchronous generation has succeeded.

## State contract

Frontend renders `queued`, `processing`, `saving`, `succeeded`, `failed` and `needs_review` from the server. It may poll only while needed and must stop on terminal state or when leaving the relevant screen. It must not convert uncertain results into a new generation.

## Ownership and security

Backend verifies JWT signature/claims and matching active MongoDB session, derives the user from JWT `sub`, and applies ownership to every read/write/download. Frontend treats server authorization and quota as authoritative.

## Confirmed infrastructure and remaining integration decisions

- Backend may use only the official Google Gen AI Node.js SDK (`@google/genai`); key is server-only and model comes from environment. One prompt produces one image. No free tier or pricing is assumed, billing is not enabled by this contract, and no provider call is authorized by this documentation task.
- Image assets are stored in Cloudinary as authenticated assets. MongoDB stores provider, opaque public ID, asset/version metadata and `deliveryMode`; do not expose Cloudinary credentials or authenticated asset URLs. Any content/download delivery must remain behind authenticated owner-scoped APIs.
- JWT stays in an HttpOnly cookie, Secure under production HTTPS; no token in localStorage or frontend state. Unsafe requests keep Origin + `X-CSRF-Token` checks. Frontend continues `credentials: include`. Exact deployment origins and signing-key rotation policy remain OPEN QUESTION.
- Confirmed product invariants remain: atomic idempotency/quota reservation, one active generation/user, UTC daily reset from PRD (quota values remain OPEN QUESTION), async state lifecycle, `succeeded` only after file + metadata persist, history retains failed/needs_review and deleted-image jobs, library shows saved non-deleted images only, and every resource is owner-scoped.


## PROPOSAL — Gemini video local experiment

Development only, enabled by `GEMINI_VIDEO_API_KEY`. Existing session, origin and CSRF policies apply; independent of image quota.

- `POST /api/v1/images/:id/video-experiment`: owner-scoped image, JSON `{ "prompt": "...", "durationSeconds": 3.5 }` (prompt 1–1000 characters, duration 0.5–5 seconds in 0.5-second steps) and `Idempotency-Key` (16–100 characters). Returns 202 with `{ id, status }`. A persisted receipt prevents reuse of the same key; Hugging Face quota applies.
- `POST /api/v1/images/:id/motion-suggestion`: empty JSON object; verifies image ownership and retrieves its original generation prompt server-side. Sends that text (not the image) to Gemini 3.1 Flash-Lite and returns `{ suggestion }` (up to 1000 characters). Local limit is 10 requests per user per hour and is reset on server restart. Provider errors use a safe message.
- Tùy chọn `soundPrompt` (1–500 ký tự) trong yêu cầu tạo video. Khi có khóa ElevenLabs và kho video, backend lưu video gốc rồi tạo bản có tiếng bằng cùng luồng quota và idempotency của ảnh động đã lưu. Trạng thái `processing` có thể kèm `stage: "sound"`. Kết quả `succeeded` trả `contentId` nếu có bản có tiếng, hoặc `message` nếu chỉ có video gốc. Endpoint nội dung với ID gốc luôn trả video gốc.
- `POST /api/v1/images/:id/motion-suggestion` nhận `{ durationSeconds? }` (mặc định 3.5 giây) để Gemini gợi ý một hành động chính theo ảnh và thời lượng, hoặc thêm `soundPromptSource` (1–1000 ký tự mô tả chuyển động) để Gemini dùng ảnh thuộc tài khoản và mô tả, trả `{ suggestion }` tối đa 500 ký tự cho hiệu ứng âm thanh.
- `POST /api/v1/images/:id/video-experiment/:videoId/retry` nhận JSON rỗng, trả 202 với cùng ID. Chỉ chấp nhận ảnh động gốc thuộc ảnh và tài khoản hiện tại đã lỗi trước khi gửi Hugging Face. Dùng lại mô tả, thời lượng và mô tả âm thanh đã lưu nếu có. Trả 409 khi trạng thái hiện tại không cho phép thử lại hoặc đang xử lý.
- `GET /api/v1/video-experiment/:id`: owner-only status. An uncertain provider outcome is `needs_review`, never automatically retried.
- `GET /api/v1/video-experiment/:id/content`: owner-only MP4. Persisted results are stored in Cloudinary as authenticated video and delivered through the backend; a temporary result after a storage error is available in memory for up to 30 minutes.
- `GET /api/v1/images/:id/videos`: owner-only list of up to 50 saved motion videos for a non-deleted source image, newest first. Each item includes id, motion prompt, duration, creation time, size and the owner-only content URL. The image detail endpoint supplies the original prompt.
- `succeeded` indicates verified Cloudinary content and saved metadata. `temporary` indicates the generated bytes are in server memory but persistence was not confirmed; download before expiry and investigate before trying generation again. Restarts lose temporary data. Old experiment receipts without stored video remain unavailable.
- One active request per backend process and up to eight temporary results. There is no application-imposed daily limit for this local experiment; provider quotas and charges still apply. Local experiment only, not suitable for multi-process/production. SDK retries are disabled and uncertain outcomes are retained to avoid repeating the same request.


Video experiment gửi ảnh và prompt tới Hugging Face Space `zerogpu-aoti/wan2-2-fp8da-aoti-faster` qua Gradio, thời lượng 0.5–5 giây theo bước 0.5 giây, mặc định 3.5 giây. Gemini chỉ dùng cho gợi ý. Server giới hạn kích thước và nguồn tải video, giữ token ở backend; quota và hàng đợi do Hugging Face quản lý.

Ảnh động hiện gắn với ảnh gốc và được xem trong chi tiết ảnh. Xóa ảnh gốc chưa xóa video liên quan trên Cloudinary; chưa có chức năng xóa hoặc dọn dẹp video, không nên dùng bản thử nghiệm này cho dữ liệu thật cần quản lý vòng đời đầy đủ. Không đổi Cloudinary account/namespace khi còn video vì receipt hiện chưa lưu cấu hình storage riêng cho từng video. Nếu lưu cloud/metadata không xác định hoặc server dừng trong lúc lưu, cần đối soát thủ công; chưa có worker phục hồi.
