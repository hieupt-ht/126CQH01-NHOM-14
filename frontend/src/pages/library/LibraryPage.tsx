import { useLanguage } from "../../services/language";
import { useState } from "react";
import Icon from "../../components/ui/Icon";
import DashboardLayout from "../../layouts/DashboardLayout";
import { api } from "../../services/api";
import { useResource, type ImageRecord, type Page, type StatsRecord } from "../../services/resources";
import { useListNavigation, useRestoreListScroll } from "../../services/listNavigation";
import ImageCard from "../../components/library/ImageCard";
import ImageActionDialog, { type ImageAction } from "../../components/library/ImageActionDialog";
import BulkDeleteDialog from "../../components/library/BulkDeleteDialog";
import "./LibraryPage.css";

export default function LibraryPage() {
  const { t } = useLanguage();
  const params = new URLSearchParams(window.location.search);
  const favoritesOnly = params.get("favorite") === "true";
  const libraryHref = favoritesOnly ? "/app/library?favorite=true" : "/app/library";
  const { cursor, previous, move } = useListNavigation();
  const { data, error, loading, reload } = useResource<Page<ImageRecord>>(
    "/images?" + new URLSearchParams({ limit: "20", ...(cursor ? { cursor } : {}),
      ...(favoritesOnly ? { favorite: "true" } : {}) }),
  );
  const stats = useResource<StatsRecord>("/stats/me");
  useRestoreListScroll(loading);
  const [favoriteError, setFavoriteError] = useState("");
  const [selected, setSelected] = useState<{ image: ImageRecord; action: ImageAction } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkMode, setBulkMode] = useState<"selected" | "all" | null>(null);
  const [message, setMessage] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const count = Number(params.get("count"));
    return params.get("notice") === "deleted"
      ? `${Number.isInteger(count) && count > 0 ? `Đã xóa ${count} ảnh khỏi thư viện. ` : "Đã xóa khỏi thư viện. "}Lịch sử tạo vẫn được giữ.` : "";
  });
  const toggleSelected = (id: string) => setSelectedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return <DashboardLayout search="" onSearch={() => undefined} favoritesOnly={favoritesOnly}
    onFavorites={() => undefined} activeItem="library" showSearch={false}>
    <div className="library-page">
      <header className="library-header">
        <div><span className="section-eyebrow">MY IMAGE LIBRARY</span><h1 tabIndex={-1}>{t("Thư viện của tôi", "My image library")}</h1><p>{t("Ảnh đã lưu của tài khoản hiện tại.", "Images saved to your account.")}</p></div>
        <a className="studio-button studio-button--primary" href="/app/create">Tạo ảnh mới</a>
      </header>
      <div className="library-filters">
        <nav className="library-filters__views" aria-label="Lọc thư viện">
          <a className={"studio-button " + (!favoritesOnly ? "studio-button--primary" : "studio-button--subtle")}
            aria-current={!favoritesOnly ? "page" : undefined} href={"/app/library"}>{t("Tất cả", "All")}</a>
          <a className={"studio-button " + (favoritesOnly ? "studio-button--primary" : "studio-button--subtle")}
            aria-current={favoritesOnly ? "page" : undefined} href={"/app/library?favorite=true"}><Icon name="heart" size={16} />Yêu thích</a>
        </nav>
      </div>
      {favoriteError && <p className="library-favorite-error" role="alert">{favoriteError}</p>}
      {message && <p role="status">{message}</p>}
      {!error && data && data.items.length > 0 && <div className="library-selection-toolbar">
        <span>{selectedIds.size ? `Đã chọn ${selectedIds.size} ảnh` : "Chọn ảnh bằng ô ở góc phải mỗi thẻ"}</span>
        <div>
          {selectedIds.size > 0 && <button type="button" className="studio-button studio-button--subtle" onClick={() => setSelectedIds(new Set())}>Bỏ chọn</button>}
          {selectedIds.size >= 2 && <button type="button" className="library-button--danger" onClick={() => setBulkMode("selected")}>Xóa đã chọn ({selectedIds.size})</button>}
          {!favoritesOnly && <button type="button" className="studio-button studio-button--subtle library-delete-all" onClick={() => setBulkMode("all")}>Xóa tất cả</button>}
        </div>
      </div>}
      {loading && !data ? <div role="status" aria-label="Đang tải thư viện">
        <span className="sr-only">Đang tải thư viện…</span>
        <div className="library-grid library-grid--skeleton" aria-hidden="true">
          {Array.from({ length: 8 }, (_, index) => <div className="library-skeleton-card" key={index}><span /><div><span /><span /></div></div>)}
        </div>
      </div> : error ? <section className="library-state" role="alert">
        <p>{error}</p><button className="studio-button studio-button--subtle" onClick={reload}>{t("Thử lại", "Try again")}</button>
        {cursor && <a className="studio-button studio-button--subtle" href={libraryHref}>Về trang đầu</a>}
      </section> : !data?.items.length ? <section className="library-state">
        <h2>{cursor ? "Trang này không còn ảnh" : favoritesOnly ? "Chưa có ảnh yêu thích" : "Bạn chưa có hình ảnh nào"}</h2>
        {cursor ? <a className="studio-button studio-button--subtle" href={libraryHref}>Về trang đầu</a>
          : favoritesOnly ? <><p>{t("Bấm trái tim trên ảnh trong thư viện để thêm vào đây.", "Select the heart on a library image to add it here.")}</p>
            <a className="studio-button studio-button--subtle" href={"/app/library"}>Xem tất cả ảnh</a></>
          : <a className="studio-button studio-button--primary" href="/app/create">Tạo ảnh mới</a>}
      </section> : <div className="library-grid">
        {data.items.map((image) => <ImageCard key={image.id} image={image} checked={selectedIds.has(image.id)} onToggle={toggleSelected}
          onFavoriteError={setFavoriteError} onFavoriteChange={() => {
            if (favoritesOnly) setSelectedIds(current => {
              const next = new Set(current);
              next.delete(image.id);
              return next;
            });
            reload();
          }}
          onAction={(action, image) => setSelected({ action, image })} />)}
      </div>}
      <nav className="library-pagination" aria-label="Phân trang thư viện">
        {(previous.length > 0 || cursor) && <button className="studio-button studio-button--subtle"
          disabled={loading} onClick={() => move(previous.at(-1) ?? "", true)}>Trang trước</button>}
        {!error && data?.nextCursor && <button className="studio-button studio-button--subtle"
          disabled={loading} onClick={() => move(data.nextCursor!)}>Trang sau</button>}
      </nav>
    </div>
    {selected && <ImageActionDialog image={selected.image} action={selected.action} onClose={() => setSelected(null)}
      onSave={async (title) => {
        await api("/images/" + selected.image.id, {
          method: selected.action === "delete" ? "DELETE" : "PATCH",
          ...(selected.action === "rename" ? { body: JSON.stringify({ title }) } : {}),
        });
        setMessage(selected.action === "delete" ? "Đã xóa khỏi thư viện. Lịch sử tạo vẫn được giữ." : "Đã lưu tên ảnh.");
        if (selected.action === "delete") setSelectedIds((current) => { const next = new Set(current); next.delete(selected.image.id); return next; });
        if (selected.action === "delete") requestAnimationFrame(() => {
          document.querySelector<HTMLElement>(".library-header h1")?.focus();
        });
        reload();
      }} />}
    {bulkMode && <BulkDeleteDialog mode={bulkMode} count={bulkMode === "selected" ? selectedIds.size : stats.data?.totals.savedImages ?? null}
      onClose={() => setBulkMode(null)} onDelete={async () => {
        const input = bulkMode === "all" ? { all: true } : { ids: [...selectedIds] };
        const result = await api<{ deletedCount: number }>("/images", { method: "DELETE", body: JSON.stringify(input) });
        window.location.assign(`/app/library?notice=deleted&count=${result.deletedCount}`);
      }} />}
  </DashboardLayout>;
}
