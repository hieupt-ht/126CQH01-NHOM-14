import { useEffect, useRef, useState, type FormEvent } from "react";
import Icon from "../ui/Icon";
import { trapDialogFocus } from "../ui/dialogFocus";
import { ApiError, type UserProfile } from "../../services/api";
import {
  prepareThreadShare, previewThreadShare, revokeThreadShare, sharedThreadPath, updateThreadShareAccess, type ShareMode,
} from "../../services/threadSharing";
import ThreadSnapshotEntries from "./ThreadSnapshotEntries";

type Props = { id: string; title: string; owner?: UserProfile; onClose(): void; onSuccess(message: string): void };

function isOutsideDialog(dialog: HTMLDialogElement, x: number, y: number) {
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  return x < left || x > right || y < top || y > bottom;
}

function shareError(reason: unknown, fallback: string) {
  if (reason instanceof ApiError) {
    if (reason.status === 404 && reason.message === "The requested resource was not found.") {
      return "Máy chủ hiện tại chưa hỗ trợ chia sẻ. Vui lòng tải lại sau khi máy chủ được cập nhật.";
    }
    if (reason.status === 0 || (reason.status >= 500 && reason.code === "API_ERROR")) {
      return "Tạm thời không kết nối được máy chủ chia sẻ. Hãy đợi vài giây rồi thử lại.";
    }
    if (reason.code === "INTERNAL_ERROR") return fallback + " Vui lòng thử lại.";
  }
  return reason instanceof Error ? reason.message : fallback;
}

export default function ThreadShareDialog({ id, title, owner, onClose, onSuccess }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pointerStartedOutside = useRef(false);
  const closing = useRef(false);
  const exitAnimation = useRef<Animation | null>(null);
  const [data, setData] = useState<Awaited<ReturnType<typeof previewThreadShare>>>();
  const [recipients, setRecipients] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    dialog.current?.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => exitAnimation.current?.cancel();
  }, []);

  const dismiss = (afterClose: () => void) => {
    if (closing.current) return;
    closing.current = true;
    const element = dialog.current;
    if (!element || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      afterClose();
      return;
    }
    element.setAttribute("data-closing", "");
    exitAnimation.current = element.animate(
      [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(.975)" }],
      { duration: 280, easing: "ease-in-out", fill: "forwards" },
    );
    void exitAnimation.current.finished.then(afterClose, () => {});
  };

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const preview = await previewThreadShare(id, controller.signal);
      if (controller.signal.aborted) return;
      setData(preview);
      if (preview.share || !preview.revision || !preview.preview.entries.length) return;
      try {
        const share = await prepareThreadShare(id, preview.revision, controller.signal);
        if (!controller.signal.aborted) setData({ ...preview, share, revision: null });
      } catch (reason) {
        if (!(reason instanceof ApiError && reason.code === "SHARE_CHANGED") || controller.signal.aborted) throw reason;
        const updated = await previewThreadShare(id, controller.signal);
        if (!updated.share) throw reason;
        if (!controller.signal.aborted) setData(updated);
      }
    };
    void load().catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(shareError(reason, "Không tải được bản xem trước."));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [id, reload]);

  const saveAccess = async (mode: ShareMode, emails?: string[]) => {
    if (!data?.share || busy || closing.current) return;
    setBusy(true);
    setError("");
    try {
      const share = await updateThreadShareAccess(id, data.share.token, mode, emails, Boolean(emails));
      setData({ ...data, share });
      setRecipients("");
      setNotice("Đã lưu quyền xem.");
    } catch (reason) {
      setError(shareError(reason, "Không thể lưu quyền xem."));
    } finally {
      setBusy(false);
    }
  };

  const invite = (event: FormEvent) => {
    event.preventDefault();
    const emails = recipients.split(/[,\s]+/).filter(Boolean);
    if (emails.length) void saveAccess("invited", emails);
  };

  const revoke = async () => {
    if (!data?.share || busy || closing.current) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await revokeThreadShare(id, data.share.token);
      dismiss(() => onSuccess("Đã thu hồi liên kết chia sẻ"));
    } catch (reason) {
      setError(shareError(reason, "Không thể thu hồi liên kết."));
    } finally {
      setBusy(false);
    }
  };

  const refresh = () => {
    setData(undefined);
    setError("");
    setLoading(true);
    setReload((count) => count + 1);
  };
  const link = data?.share ? new URL(sharedThreadPath(data.share.token), window.location.origin).href : "";
  const copy = async () => {
    if (!link || busy || loading || closing.current) return;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      setNotice("Không sao chép được liên kết. Hãy kiểm tra quyền clipboard rồi thử lại.");
      return;
    }
    dismiss(() => onSuccess("Đã sao chép liên kết"));
  };

  const ownerRow = owner && (
    <div className="thread-share-dialog__owner">
      <span className="thread-share-dialog__avatar" aria-hidden="true">{owner.displayName.trim().slice(0, 1).toUpperCase()}</span>
      <div><strong>{owner.displayName}</strong><span>{owner.email}</span></div>
      <span>Chủ sở hữu</span>
    </div>
  );

  return (
    <dialog ref={dialog} className="image-action-dialog thread-share-dialog" aria-label="Chia sẻ cuộc trò chuyện"
      onKeyDown={trapDialogFocus} onCancel={(event) => { event.preventDefault(); if (!busy) dismiss(onClose); }}
      onPointerDown={(event) => {
        pointerStartedOutside.current = event.target === event.currentTarget &&
          isOutsideDialog(event.currentTarget, event.clientX, event.clientY);
      }}
      onClick={(event) => {
        const startedOutside = pointerStartedOutside.current;
        pointerStartedOutside.current = false;
        if (!busy && startedOutside && event.target === event.currentTarget &&
          isOutsideDialog(event.currentTarget, event.clientX, event.clientY)) dismiss(onClose);
      }}>
      <header>
        <h2 ref={heading} tabIndex={-1}>Chia sẻ {data?.preview.title ?? title}</h2>
      </header>
      <div className="thread-share-dialog__description">
        <Icon name="info" size={17} />
        <p><strong>Người nhận xem được mô tả và ảnh trong bản chia sẻ.</strong> Các lượt tạo sau sẽ không xuất hiện.</p>
      </div>
      <section className="thread-share-dialog__preview" aria-label="Nội dung chia sẻ" tabIndex={data?.preview.entries.length ? 0 : undefined}>
        {data?.preview.entries.length ? <ThreadSnapshotEntries entries={data.preview.entries} />
          : loading ? <p className="thread-share-dialog__state" role="status">Đang tải bản xem trước…</p>
            : <p className="thread-share-dialog__state">{error ? "Bản xem trước chưa tải được." : "Cuộc trò chuyện chưa có mô tả để chia sẻ."}</p>}
      </section>
      {data?.share && (
        <div className="thread-share-dialog__controls">
          <form className="thread-share-dialog__invite" onSubmit={invite}>
            <input type="email" multiple required value={recipients} disabled={busy}
              aria-label="Email người được mời" placeholder="Thêm người bằng email"
              onChange={(event) => setRecipients(event.target.value)} />
            {recipients.trim() && (
              <button type="submit" className="studio-button studio-button--subtle" disabled={busy}>Mời</button>
            )}
          </form>
          <div className="thread-share-dialog__access">
            <label>
              <span>Ai có thể xem?</span>
              <select value={data.share.mode} disabled={busy}
                onChange={(event) => void saveAccess(event.target.value === "link" ? "link" : "invited")}>
                <option value="invited">{data.share.invitedCount
                  ? `Chỉ người được mời (${data.share.invitedCount})` : "Chỉ mình bạn"}</option>
                <option value="link">Bất kỳ ai có liên kết</option>
              </select>
            </label>
            {ownerRow}
          </div>
        </div>
      )}
      {error && (
        <div className="thread-share-dialog__error">
          <p role="alert">{error}</p>
          <button type="button" className="studio-button studio-button--subtle" onClick={refresh}>Tải lại bản xem trước</button>
        </div>
      )}
      <p className="thread-share-dialog__notice" role="status">{notice}</p>
      <div className="image-action-dialog__actions thread-share-dialog__footer">
        {data?.share && (
          <button type="button" className="studio-button studio-button--subtle" disabled={busy} onClick={() => void revoke()}>
            Thu hồi liên kết
          </button>
        )}
        <button type="button" className="studio-button studio-button--subtle" disabled={!link || loading || busy}
          aria-busy={loading} onClick={() => void copy()}>
          {loading ? <span className="thread-share-dialog__spinner" aria-hidden="true" /> : <Icon name="link" size={16} />}
          Sao chép liên kết
        </button>
      </div>
    </dialog>
  );
}
