# Deploy production: Vercel + Azure VM + MongoDB Atlas

> **11/12/2026:** VM backend chuyển từ Azure East Asia (Hong Kong) sang **Southeast Asia (Singapore)**,
> vì Gemini API từ chối yêu cầu từ Hong Kong (`400 User location is not supported`), làm hỏng nút gợi ý ảnh động.
> Khi chọn vùng VM, chọn vùng Gemini API hỗ trợ.

Cập nhật 10/12/2026. Hướng dẫn này là **PROPOSAL** chưa nghiệm thu live. Chưa có lần deploy thật nào chạy theo tài liệu này; làm xong phần [Kiểm tra sau deploy](#8-kiểm-tra-sau-deploy) mới coi là chạy được.

Việc dùng MongoDB Atlas thay cho "MongoDB local replica set" trong `AGENTS.md` là **OPEN QUESTION**, cần nhóm chốt trước khi coi đây là phương án chính thức.

## Kiến trúc

```
Trình duyệt ──HTTPS──> Vercel (frontend tĩnh)
                          │  rewrite /api/*  (cùng domain với trang → cookie, CSRF giữ nguyên)
                          ▼
                    VM Azure: Caddy (HTTPS, Let's Encrypt)
                          ▼
                    backend Node (API + worker, volume checkpoint)
                          ├─> MongoDB Atlas M0 (replica set)
                          ├─> Cloudflare Workers AI (FLUX)
                          └─> Cloudinary (ảnh, authenticated)
```

| File | Vai trò |
|---|---|
| `backend/Dockerfile.prod` | Build TypeScript, chạy `node dist/server.js` bằng user `node` |
| `compose.prod.yaml` | Backend + Caddy trên VM. Không có MongoDB, không có frontend |
| `deploy/Caddyfile` | HTTPS cho `API_DOMAIN`, chỉ chuyển `/api/*` vào backend |
| `deploy/production.env.example` | Mẫu biến môi trường, không chứa secret |
| `frontend/vercel.json` | Rewrite `/api/*` sang VM và trả `index.html` cho các route của app |

Docker dev (`compose.yaml`, `backend/Dockerfile`, `frontend/Dockerfile`) không đổi.

## 1. Chuẩn bị Azure

1. VM Ubuntu, size **B2ats v2** (nằm trong ưu đãi 750 giờ của Azure for Students; B2ts v2 thì không).
2. *Network settings*: mở **80** và **443** cho mọi nguồn; **22** chỉ cho IP của các thành viên.
3. Public IP → *Configuration* → đặt **DNS name label**. Domain có dạng `<label>.<region>.cloudapp.azure.com`; đây là `API_DOMAIN`.
4. Đặt budget alert trong *Cost Management*.
5. VM 1 GB RAM không đủ để `npm ci` + `tsc` an toàn. Tạo swap 2 GB một lần:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 2. Chuẩn bị MongoDB Atlas

Cluster M0, user riêng cho app (readWrite trên `flux_studio`), *Network Access* chỉ có IP công khai của VM. URI dạng `mongodb+srv://<cluster-host>/flux_studio?retryWrites=true&w=majority`, **không** chèn user/password vào URI: backend đọc `MONGODB_USERNAME` và `MONGODB_PASSWORD` riêng.

Atlas là replica set nên đáp ứng điều kiện backend kiểm tra khi `GENERATION_ENABLED=true`.

## 3. Lấy code và tạo `.env.production` trên VM

```bash
git clone https://github.com/hieupt-ht/126CQH01-NHOM-14.git /opt/flux-studio
cd /opt/flux-studio
cp deploy/production.env.example .env.production
chmod 640 .env.production
nano .env.production
```

- `JWT_SECRET`: tạo bằng `openssl rand -base64 48`.
- `FRONTEND_ORIGIN`: domain Vercel production, ví dụ `https://flux-studio.vercel.app`, không có `/` ở cuối. Chưa có thì để tạm, điền ở bước 6.
- Để `GENERATION_ENABLED=false` cho lần chạy đầu.

`.env.production` bị Git bỏ qua (`.env.*`). Không dán nội dung file vào chat, issue hay log.

## 4. Chạy backend và Caddy

```bash
cd /opt/flux-studio
docker compose -f compose.prod.yaml --env-file .env.production up -d --build
docker compose -f compose.prod.yaml --env-file .env.production ps
docker compose -f compose.prod.yaml --env-file .env.production logs -f backend
```

Backend phải báo `Backend listening on port 3000.` Caddy tự xin chứng chỉ khi port 80/443 mở và DNS label trỏ đúng IP.

Kiểm tra từ máy cá nhân: `https://<API_DOMAIN>/api/health` trả `{"status":"ok"}`.

## 5. Tạo index MongoDB (một lần, và sau mỗi lần đổi model)

Production tắt `MONGOOSE_AUTO_INDEX`, nên chạy:

```bash
docker compose -f compose.prod.yaml --env-file .env.production run --rm backend node dist/scripts/create-indexes.js
```

Lệnh chỉ tạo index còn thiếu, không xóa index nào.

## 6. Vercel

1. `frontend/vercel.json` đang trỏ `/api/*` tới `flux-studio-api.southeastasia.cloudapp.azure.com` (DNS name label của VM hiện tại). Đổi VM hoặc label thì sửa dòng này và `API_DOMAIN` cho khớp, commit qua PR như bình thường.
2. Vercel → *Add New Project* → import repo → **Root Directory = `frontend`**. Framework Vite, build `npm run build`, output `dist` (đã khai báo trong `vercel.json`).
3. Sau lần deploy đầu, lấy domain production (ví dụ `https://flux-studio.vercel.app`), điền vào `FRONTEND_ORIGIN` trên VM rồi chạy lại lệnh `up -d` ở bước 4.

Bản *Preview* của Vercel có domain khác `FRONTEND_ORIGIN` nên đăng nhập và mọi thao tác ghi sẽ bị từ chối (`ORIGIN_NOT_ALLOWED`). Chỉ dùng domain production.

## 7. Bật tạo ảnh

Khi Atlas, Cloudflare và Cloudinary đã điền đủ: đặt `GENERATION_ENABLED=true`, chạy lại `up -d`. `PROMPT_TRANSLATION_ENABLED` phải giữ `false`: backend từ chối `true` ở production cho tới khi nhóm duyệt.

### Bật ảnh động (tuỳ chọn)

Mặc định tắt ở production. Cờ này cũng bật nút **Tạo 3D** (cùng `HUGGINGFACE_TOKEN`; file GLB nằm ở `/app/data/models` trong volume `backend_checkpoints`). Để bật: điền `GEMINI_VIDEO_API_KEY` (Google AI Studio, có thể tính phí) và `HUGGINGFACE_TOKEN` (dạng `hf_...`, dùng hạn mức ZeroGPU của tài khoản), đặt `VIDEO_ENABLED=true`, rồi chạy lại `up -d`. Thiếu key hoặc thiếu Cloudinary thì backend từ chối khởi động. Tùy chọn: `HUGGINGFACE_TOKEN_3D` (token của một tài khoản Hugging Face khác) để Tạo 3D dùng hạn mức ZeroGPU riêng, không tranh với ảnh động; bỏ trống thì Tạo 3D dùng `HUGGINGFACE_TOKEN`. Mỗi token chỉ nên thuộc về tài khoản thật của một thành viên. Trạng thái video tạm giữ trong RAM của một tiến trình, nên chỉ chạy một container backend.

## 8. Kiểm tra sau deploy

| # | Kiểm tra | Kỳ vọng |
|---|---|---|
| 1 | `https://<API_DOMAIN>/api/health` | `{"status":"ok"}`, chứng chỉ hợp lệ |
| 2 | Đăng ký, đăng nhập trên domain Vercel | Thành công; cookie `flux_session` có `HttpOnly`, `Secure` |
| 3 | Đăng xuất rồi tải lại trang | Bị đưa về trang đăng nhập |
| 4 | Tạo ảnh không kèm ảnh tham chiếu | Job đi tới `succeeded`, ảnh hiện trong thư viện |
| 5 | Tạo ảnh kèm 1 ảnh tham chiếu nhỏ (< 1 MB) | Thành công |
| 6 | Kèm ảnh tham chiếu lớn (5–10 MB) | Xem mục giới hạn bên dưới |
| 7 | Mở/ tải ảnh, xóa ảnh | Đúng quyền sở hữu |
| 8 | `docker compose ... restart backend` khi đang có job | Job không bị tạo lại; đi tới trạng thái cuối hoặc `needs_review` |

Ghi kết quả từng dòng (PASS/FAIL/BLOCKED) kèm bằng chứng. Mục 2 là điều kiện tiên quyết: nếu bị `ORIGIN_NOT_ALLOWED` dù `FRONTEND_ORIGIN` đúng, nghĩa là rewrite của Vercel không giữ header `Origin`; ghi lại và dừng để nhóm quyết định.

## Giới hạn đã biết

- **Kích thước request qua Vercel.** Vercel giới hạn body khoảng 4,5 MB cho Functions; tài liệu không nói rõ giới hạn riêng cho rewrite tới domain ngoài. App cho tối đa 4 ảnh × 10 MiB và frontend chưa thu nhỏ ảnh trước khi gửi, nên ảnh lớn có thể lỗi `413`. Hướng xử lý (**OPEN QUESTION**): thu nhỏ ảnh ở frontend trước khi upload (backend vốn chuẩn hóa về ≤ 511 px) hoặc giảm giới hạn hiển thị cho người dùng.
- **Rate limit đăng nhập.** Vercel ghi đè `X-Forwarded-For`, Caddy mặc định không tin header từ bên ngoài, nên với `TRUST_PROXY_HOPS=1` backend thấy IP của edge Vercel chứ không phải IP người dùng. Người dùng đi chung một edge sẽ chung hạn mức 10 lần/15 phút. Không bật `trusted_proxies` toàn dải ở Caddy, vì khi đó ai gọi thẳng vào VM cũng giả được IP để vượt rate limit. Rate limit nằm trong RAM, reset khi restart.
- **Một VM, một tiến trình.** Không có dự phòng; VM khởi động lại thì app gián đoạn vài chục giây. Checkpoint nằm trong volume `backend_checkpoints` nên vẫn còn sau restart container; xóa volume là mất khả năng phục hồi job đang dở.
- **Atlas M0**: 512 MB, không backup tự động. Ảnh nằm trên Cloudinary nên Mongo chỉ chứa metadata.

## Cập nhật bản mới

```bash
cd /opt/flux-studio
git pull
docker compose -f compose.prod.yaml --env-file .env.production up -d --build
```

Báo trong nhóm trước khi deploy để hai người không chạy cùng lúc. Docker giữ image cũ cho tới khi bản mới build xong; dọn bớt bằng `docker image prune -f` khi ổ đầy.

### Google, khôi phục mật khẩu và âm thanh

- Google Cloud: tạo OAuth Web Client, thêm frontend production và localhost vào Authorized JavaScript origins. Cấu hình GOOGLE_CLIENT_ID ở backend. Email đã có tài khoản phải liên kết Google từ Cài đặt sau khi đăng nhập vào tài khoản đó.
- Gmail: dùng tài khoản gửi riêng với xác minh hai bước và App Password. Cấu hình RECOVERY_GMAIL_ADDRESS và RECOVERY_GMAIL_APP_PASSWORD trên VM. Kiểm tra VM mở được kết nối TLS tới smtp.gmail.com:465. Không ghi App Password vào repo.
- Chạy lệnh tạo chỉ mục theo hướng dẫn ở trên trước khi bật các tính năng tài khoản, để có unique index cho Google subject và TTL cho mã khôi phục.
- ELEVENLABS_API_KEY bật nút Thêm âm thanh trong Chi tiết ảnh đối với video đã lưu. Docker backend có FFmpeg. Giới hạn mặc định 15 lượt ElevenLabs/tài khoản/ngày (DAILY_SOUND_USER_LIMIT) và 100 lượt toàn hệ thống/ngày (DAILY_SOUND_APP_LIMIT), đặt lại lúc 00:00 UTC. Lượt được giữ lúc nhận yêu cầu gọi ElevenLabs. Bản thu tiếng mèo và hiệu ứng gió tổng hợp không dùng lượt ElevenLabs. Bản MP4 có tiếng là tệp riêng.
