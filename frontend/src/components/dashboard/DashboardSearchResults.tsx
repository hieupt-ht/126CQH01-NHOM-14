import { useEffect, useState } from "react";
import { api } from "../../services/api";
import type { ImageRecord, Page } from "../../services/resources";
import { UI_PREVIEW } from "../../services/uiPreview";
import { demoArtworks, type DemoArtwork } from "../../pages/dashboard/dashboardData";
import ReferenceArtwork from "./ReferenceArtwork";
import "./DashboardSearchResults.css";

const resultLimit = 5;

function normalize(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();
}

export default function DashboardSearchResults({query, onSelect}: {
  query: string;
  onSelect: (artwork: DemoArtwork) => void;
}) {
  const [result, setResult] = useState<{ query: string; images: ImageRecord[]; error: boolean }>();
  useEffect(() => {
    if (UI_PREVIEW || !normalize(query)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ search: query, limit: String(resultLimit) });
      void api<Page<ImageRecord>>("/images?" + params, { signal: controller.signal })
        .then(({ items }) => {
          if (!controller.signal.aborted) setResult({ query, images: items, error: false });
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult({ query, images: [], error: true });
        });
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);

  const term = normalize(query);
  if (!term) return null;
  const inspiration = demoArtworks.filter(artwork =>
    [artwork.title, artwork.category, artwork.prompt].some(value => normalize(value).includes(term))
  ).slice(0, resultLimit);
  const library = result?.query === query ? result : undefined;

  const images = library?.images ?? [];
  const loading = !UI_PREVIEW && !library;
  const hasResults = images.length > 0 || inspiration.length > 0;

  return <div className="dashboard-search-results" aria-label="Kết quả tìm ảnh">
    {hasResults && <ul>
      {inspiration.map(artwork => <li key={"sample-" + artwork.id}>
        <button type="button" className="dashboard-search-results__item" onClick={() => onSelect(artwork)}>
          <ReferenceArtwork className="dashboard-search-results__thumb" region={artwork.region} label="" loading="eager" />
          <strong>{artwork.title}</strong>
        </button>
      </li>)}
      {images.map(image => <li key={"saved-" + image.id}>
        <a className="dashboard-search-results__item" href={"/app/images/" + encodeURIComponent(image.id)}>
          <img className="dashboard-search-results__thumb" src={image.contentUrl} alt="" loading="lazy" decoding="async" />
          <strong>{image.title}</strong>
        </a>
      </li>)}
    </ul>}
    {loading ? <p role="status">Đang tìm ảnh…</p>
      : library?.error ? <p role="status">Chưa tải được toàn bộ kết quả. Vui lòng thử lại.</p>
      : !hasResults ? <p role="status">Không tìm thấy ảnh phù hợp. Hãy thử từ khóa khác.</p>
      : null}
  </div>;
}
