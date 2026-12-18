import { useState, type FormEvent } from "react";
import { api } from "../../services/api";

export default function PasswordRecovery({ initialEmail, onClose }: { initialEmail: string; onClose: () => void }) {
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (step === "email") {
        await api("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email }) });
        setStep("code");
        setStatus("Nếu email có tài khoản dùng mật khẩu, bạn sẽ nhận được mã xác nhận.");
      } else {
        if (password !== confirmPassword) throw new Error("Mật khẩu xác nhận chưa khớp.");
        await api("/auth/password/reset", { method: "POST", body: JSON.stringify({ email, code, password }) });
        setStep("done");
        setStatus("Đã đặt lại mật khẩu. Hãy đăng nhập lại.");
      }
    } catch (error) { setStatus(error instanceof Error ? error.message : "Không thể đặt lại mật khẩu."); }
    finally { setBusy(false); }
  }
  return <section className="recovery-panel" aria-label="Đặt lại mật khẩu">
    <h2>Đặt lại mật khẩu</h2>
    {step !== "done" && <form onSubmit={send} className="recovery-form">
      <label>Email <input type="email" autoComplete="email" required value={email} readOnly={step === "code"}
        onChange={event => setEmail(event.target.value)} /></label>
      {step === "code" && <>
        <label>Mã xác nhận <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
          required value={code} onChange={event => setCode(event.target.value)} /></label>
        <label>Mật khẩu mới <input type="password" autoComplete="new-password" minLength={8} maxLength={128}
          required value={password} onChange={event => setPassword(event.target.value)} /></label>
        <label>Xác nhận mật khẩu <input type="password" autoComplete="new-password" minLength={8} maxLength={128}
          required value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} /></label>
      </>}
      <button type="submit" className="login-submit" disabled={busy}>{step === "email" ? "Gửi mã xác nhận" : "Đặt lại mật khẩu"}</button>
      {step === "code" && <button type="button" className="studio-button studio-button--subtle" disabled={busy}
        onClick={() => { setStep("email"); setCode(""); setStatus(""); }}>Đổi email hoặc gửi lại mã</button>}
    </form>}
    {status && <p role="status">{status}</p>}
    <button type="button" className="studio-button studio-button--subtle" onClick={onClose}>Quay lại đăng nhập</button>
  </section>;
}
