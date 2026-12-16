import { useState } from "react";
import type { ThreadSnapshot } from "../../services/threadSharing";
import "./ThreadShare.css";

function SnapshotImage({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return failed
    ? <p>Ảnh này hiện không khả dụng.</p>
    : <img src={url} alt="Ảnh được tạo từ mô tả trên" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

export default function ThreadSnapshotEntries({ entries }: Pick<ThreadSnapshot, "entries">) {
  return (
    <ol className="thread-snapshot">
      {entries.map(({ prompt, imageUrl }, index) => (
        <li key={index}>
          <p>{prompt}</p>
          {imageUrl && <SnapshotImage key={imageUrl} url={imageUrl} />}
        </li>
      ))}
    </ol>
  );
}
