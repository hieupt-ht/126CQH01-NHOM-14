import { useEffect, useState } from "react";
import Brand from "../../components/dashboard/Brand";
import ThreadSnapshotEntries from "../../components/create/ThreadSnapshotEntries";
import Icon from "../../components/ui/Icon";
import { ApiError } from "../../services/api";
import { getSharedThread, validShareToken, type ThreadSnapshot } from "../../services/threadSharing";

export default function SharedThreadPage() {
  const [token, setToken] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    const update = () => setToken(window.location.hash.slice(1));
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return <SharedThread key={token} token={token} />;
}

function SharedThread({ token }: { token: string }) {
  const [snapshot, setSnapshot] = useState<ThreadSnapshot>();
  const [error, setError] = useState<{ message: string; login: boolean; unavailable: boolean }>();
  const invalidToken = !validShareToken(token);
  const unavailable = invalidToken || error?.unavailable === true;

  useEffect(() => {
    const controller = new AbortController();
    if (validShareToken(token)) {
      getSharedThread(token, controller.signal).then(setSnapshot).catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        const login = reason instanceof ApiError && [401, 403].includes(reason.status);
        setError({
          message: reason instanceof Error ? reason.message : "Không tải được cuộc trò chuyện.",
          login,
          unavailable: reason instanceof ApiError && reason.status === 404,
        });
      });
    }
    return () => controller.abort();
  }, [token]);

  if (unavailable) {
    return (
      <main className="shared-thread-page shared-thread-page--unavailable">
        <section className="shared-thread-page__unavailable" aria-labelledby="share-unavailable-title">
          <Brand href="/app" className="shared-thread-page__unavailable-brand" />
          <h1 id="share-unavailable-title">Liên kết chia sẻ không khả dụng</h1>
          <p role="alert">{invalidToken ? "Địa chỉ liên kết không hợp lệ." : error?.message}</p>
          <p>Bạn có thể đóng tab này hoặc mở FLUX Studio để tạo ảnh từ ý tưởng của mình.</p>
          <a className="studio-button studio-button--subtle shared-thread-page__unavailable-action" href="/app">
            Mở FLUX Studio <Icon name="arrow" size={16} />
          </a>
        </section>
      </main>
    );
  }

  return (
    <div className="shared-thread-page">
      <header className="shared-thread-page__header">
        <Brand href="/app" />
        <h1>{snapshot?.title ?? "Cuộc trò chuyện được chia sẻ"}</h1>
        <a className="studio-button studio-button--subtle shared-thread-page__studio" href="/app">
          <span>Mở FLUX Studio</span><Icon name="arrow" size={16} />
        </a>
      </header>
      <main className="shared-thread-page__content">
        {error ? (
          <>
            <p role="alert">{error.message}</p>
            {error.login && <a className="studio-button studio-button--primary" href={"/login#shared=" + token}>
              Đăng nhập bằng tài khoản được mời
            </a>}
          </>
        ) : snapshot ? (
          <>
            <p className="shared-thread-page__label">Bản chia sẻ chỉ đọc</p>
            <ThreadSnapshotEntries entries={snapshot.entries} />
          </>
        ) : <p role="status">Đang tải cuộc trò chuyện…</p>}
      </main>
    </div>
  );
}
