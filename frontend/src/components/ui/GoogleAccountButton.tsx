import { useEffect, useRef, useState } from "react";
import { api } from "../../services/api";
import { UI_PREVIEW } from "../../services/uiPreview";

type Identity = {
  initialize(options: { client_id: string; nonce: string; ux_mode: "popup"; callback: (result: { credential: string }) => void }): void;
  renderButton(host: HTMLElement, options: { type: "standard"; text: "continue_with"; locale: string; size?: "large"; shape?: "pill"; theme?: "outline" }): void;
};
const identity = () => (window as Window & { google?: { accounts?: { id: Identity } } }).google?.accounts?.id;
let scriptPromise: Promise<Identity> | undefined;
function loadGoogle() {
  const existing = identity();
  if (existing) return Promise.resolve(existing);
  scriptPromise ??= new Promise<Identity>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => {
      const provider = identity();
      if (provider) resolve(provider);
      else reject(new Error("Không tải được đăng nhập Google."));
    };
    script.onerror = () => { script.remove(); reject(new Error("Không tải được đăng nhập Google.")); };
    document.head.append(script);
  }).catch(error => { scriptPromise = undefined; throw error; });
  return scriptPromise;
}
export type AuthOptions = { googleClientId: string | null; recoveryEnabled: boolean };

export default function GoogleAccountButton({ mode, clientId, onComplete }: {
  mode: "login" | "link";
  clientId: string;
  onComplete: (result: { welcome?: boolean }) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const action = useRef(onComplete);
  action.current = onComplete;
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (UI_PREVIEW) return;
    const container = host.current;
    let active = true;
    let submitting = false;
    async function prepare() {
      const google = await loadGoogle();
      if (!active || !container) return;
      const { nonce } = await api<{ nonce: string }>("/auth/google/challenge", { method: "POST" });
      if (!active) return;
      google.initialize({ client_id: clientId, nonce, ux_mode: "popup", callback: ({ credential }) => {
        if (!active || submitting) return;
        submitting = true;
        container.replaceChildren();
        void api<{ welcome?: boolean }>("/auth/google/" + mode, {
          method: "POST", body: JSON.stringify({ credential }),
        }).then(result => { if (active) action.current(result); }).catch(reason => {
          if (active) setError(reason instanceof Error ? reason.message : "Không thể xác minh Google.");
        });
      } });
      container.replaceChildren();
      google.renderButton(container, {
        type: "standard", text: "continue_with", locale: "vi",
        ...(mode === "login" ? { size: "large", shape: "pill", theme: "outline" } : {}),
      });
    }
    void prepare().catch(reason => { if (active) setError(reason.message); });
    return () => { active = false; container?.replaceChildren(); };
  }, [attempt, clientId, mode]);
  return <div>
    <div ref={host} />
    {error && <div role="alert"><p>{error}</p><button type="button" className="studio-button studio-button--subtle"
      onClick={() => { setError(""); setAttempt(value => value + 1); }}>Thử lại với Google</button></div>}
  </div>;
}
