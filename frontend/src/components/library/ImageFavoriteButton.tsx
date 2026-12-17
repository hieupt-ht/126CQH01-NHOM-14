import { useRef, useState } from "react";
import { api } from "../../services/api";
import type { ImageRecord } from "../../services/resources";
import Icon from "../ui/Icon";

export default function ImageFavoriteButton({ image, iconOnly = false, onChange, onError }: {
  image: ImageRecord;
  iconOnly?: boolean;
  onChange: () => void;
  onError: (message: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const [saved, setSaved] = useState<boolean | null>(null);
  const favorite = saved ?? image.isFavorite;
  const label = favorite ? "Bỏ yêu thích" : "Yêu thích";

  async function toggle() {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    onError("");
    try {
      const updated = await api<ImageRecord>("/images/" + encodeURIComponent(image.id), {
        method: "PATCH", body: JSON.stringify({ isFavorite: !favorite }),
      });
      setSaved(updated.isFavorite);
      onChange();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Không lưu được trạng thái yêu thích.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <button type="button" className={"studio-button studio-button--subtle" + (iconOnly ? " library-image-card__favorite" : "")}
    aria-label={label + " ảnh " + image.title} aria-pressed={favorite} title={label}
    disabled={saving} onClick={() => void toggle()}>
    <Icon name="heart" size={18} filled={favorite} />{!iconOnly && (saving ? "Đang lưu…" : label)}
  </button>;
}
