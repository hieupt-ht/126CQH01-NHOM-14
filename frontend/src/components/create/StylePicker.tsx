import { useLanguage } from "../../services/language";
import { useRef } from "react";
import { styleOptions, type ImageStyle } from "../../domain/generationOptions";
import Icon from "../ui/Icon";
import watercolor from "../../assets/styles/watercolor-reference.png";
import cinematic from "../../assets/styles/cinematic-reference.png";
import photographic from "../../assets/styles/photographic-reference.png";
import illustration from "../../assets/styles/illustration-reference.png";
import anime from "../../assets/styles/anime-reference.png";
import oil from "../../assets/styles/oil-painting-reference.png";
import threeD from "../../assets/styles/3d-reference.png";
import comic from "../../assets/styles/comic-reference.png";
import winter from "../../assets/themes/winter-reference.png";
import christmas from "../../assets/themes/christmas-reference.png";
import tet from "../../assets/themes/tet-reference.png";
import spring from "../../assets/themes/spring-reference.png";
import summer from "../../assets/themes/summer-reference.png";
import autumn from "../../assets/themes/autumn-reference.png";
import fairytale from "../../assets/themes/fairytale-reference.png";
import space from "../../assets/themes/space-reference.png";
import "./StylePicker.css";

const images: Record<Exclude<ImageStyle, "none">, string> = {
  watercolor, cinematic, photographic, illustration, anime, "oil-painting": oil, "3d": threeD, comic,
  winter, christmas, tet, spring, summer, autumn, fairytale, space,
};

export function StyleArtwork({ style }: { style: Exclude<ImageStyle, "none"> }) {
  return <span className="style-card__media" aria-hidden="true">
    <span className="style-card__motion">
      <img className={`style-card__art style-card__art--${style}`} src={images[style]} alt="" loading="lazy" />
    </span>
  </span>;
}

export default function StylePicker({ value, onChange, disabled, onCommit, horizontal = false }: {
  value: ImageStyle; onChange: (style: ImageStyle) => void; disabled: boolean; onCommit?: () => void; horizontal?: boolean;
}) {
  const { english, t } = useLanguage();
  const strip = useRef<HTMLDivElement>(null);
  const scrollStyles = (direction: number) => {
    const list = strip.current;
    if (list) list.scrollBy({ left: direction * list.clientWidth * 0.8 });
  };
  return <fieldset className={horizontal ? "style-picker style-picker--horizontal" : "style-picker"} disabled={disabled} aria-describedby="style-picker-note">
    <legend>Phong cách tạo ảnh</legend>
    <label className="style-picker__free">
      <input type="radio" name="imageStyle" value="none" checked={value === "none"} onChange={() => onChange("none")} onClick={event => { if (event.detail > 0) onCommit?.(); }} />
      <span>Theo mô tả của tôi</span><small>Không thêm phong cách</small>
    </label>
    {horizontal && <div className="style-picker__navigation">
      <button type="button" className="studio-icon-button" aria-label="Cuộn phong cách sang trái" onClick={() => scrollStyles(-1)}><Icon name="arrow" size={15} /></button>
      <button type="button" className="studio-icon-button" aria-label="Cuộn phong cách sang phải" onClick={() => scrollStyles(1)}><Icon name="arrow" size={15} /></button>
    </div>}
    <div ref={strip} className="style-picker__grid">
      {styleOptions.filter(option => option.value !== "none").map(option =>
        <label key={option.value} className={`style-card ${value === option.value ? "style-card--selected" : ""}`}>
          <input type="radio" name="imageStyle" value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} onClick={event => { if (event.detail > 0) onCommit?.(); }} />
          <StyleArtwork style={option.value} />
          <span className="style-card__name">{english ? option.labelEnglish : option.label}</span>
          <span className="style-card__check" aria-hidden="true"><Icon name="check" size={14} /></span>
        </label>)}
    </div>
    <p id="style-picker-note">Ảnh minh họa phong cách, không phải kết quả của mô tả hiện tại. Chỉ tạo ảnh khi bạn nhấn Tạo ảnh.</p>
  </fieldset>;
}
