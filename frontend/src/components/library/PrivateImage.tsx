import { useEffect, useState, type MouseEventHandler } from "react";
import "./PrivateImage.css";

type PrivateImageProps = {
  src: string;
  title: string;
  className?: string;
  href?: string;
  onFollow?: MouseEventHandler<HTMLAnchorElement>;
};

// Shared by library cards, detail/lightbox and delete confirmation.
export default function PrivateImage(props: PrivateImageProps) {
  return <PrivateImageRequest key={props.src} {...props} />;
}

function PrivateImageRequest({ src, title, className = "", href, onFollow }: PrivateImageProps) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!failed || attempt !== 0) return;
    const retry = window.setTimeout(() => {
      setAttempt(1);
      setFailed(false);
    }, 750);
    return () => window.clearTimeout(retry);
  }, [failed, attempt]);

  if (failed && attempt > 0) {
    return (
      <div className={"private-image-fallback " + className}>
        <p role="status">Không tải được ảnh. Thông tin ảnh vẫn được giữ.</p>
        <button type="button" className="studio-button studio-button--subtle"
          onClick={() => { setFailed(false); setAttempt(0); }}>
          Tải lại ảnh
        </button>
      </div>
    );
  }

  const picture = <img key={attempt} className={className} src={src} alt={title}
    loading="lazy" onError={() => setFailed(true)} />;
  return href ? <a href={href} onClick={onFollow}>{picture}</a> : picture;
}
