import { useEffect, useRef, useState, type FormEvent } from "react";
import Icon from "../../components/ui/Icon";
import { api, ApiError } from "../../services/api";

const RETURN_TO_LOGIN_MS = 3000;

type Step = "email" | "code" | "password" | "done";

export default function PasswordRecovery({ initialEmail, recoveryEnabled, onClose }: { initialEmail: string; recoveryEnabled?: boolean; onClose: (resetEmail?: string) => void }) {
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [step, setStep] = useState<Step>("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deadline, setDeadline] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step !== "code" || !deadline) return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) window.clearInterval(timer);
    }, 200);
    return () => window.clearInterval(timer);
  }, [deadline, step]);

  useEffect(() => {
    if (step === "code" && deadline > performance.now()) codeInput.current?.focus();
  }, [step, deadline]);

  useEffect(() => {
    if (step === "password") passwordInput.current?.focus();
  }, [step]);

  useEffect(() => {
    if (step !== "done") return;
    const timer = window.setTimeout(() => onClose(email.trim()), RETURN_TO_LOGIN_MS);
    return () => window.clearTimeout(timer);
  }, [step, onClose, email]);

  function returnToEmail() {
    setStep("email");
    setCode("");
    setResetToken("");
    setPassword("");
    setConfirmPassword("");
    setError("");
  }

  async function requestCode() {
    if (busy || recoveryEnabled === false) return;
    setError("");
    setBusy(true);
    try {
      const { expiresInSeconds } = await api<{ expiresInSeconds: number }>("/auth/password/forgot", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setCode("");
      setSecondsLeft(Math.ceil(expiresInSeconds));
      setDeadline(performance.now() + expiresInSeconds * 1000);
      setStep("code");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không thể gửi mã xác nhận.");
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || recoveryEnabled === false) return;
    if (step === "email") {
      await requestCode();
      return;
    }
    if (step === "code" && (code.length !== 6 || performance.now() >= deadline)) return;
    setBusy(true);
    setError("");
    try {
      if (step === "code") {
        const { resetToken: token } = await api<{ resetToken: string }>("/auth/password/verify", {
          method: "POST", body: JSON.stringify({ email, code }),
        });
        setResetToken(token);
        setCode("");
        setStep("password");
      } else if (step === "password") {
        if (password !== confirmPassword) throw new Error("Mật khẩu xác nhận chưa khớp.");
        await api("/auth/password/reset", { method: "POST", body: JSON.stringify({ email, resetToken, password }) });
        setResetToken("");
        setPassword("");
        setConfirmPassword("");
        setStep("done");
      }
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "RESET_GRANT_INVALID") returnToEmail();
      setError(reason instanceof Error ? reason.message : "Không thể đặt lại mật khẩu.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="recovery-panel" aria-label="Đặt lại mật khẩu">
    {recoveryEnabled === false && <p className="recovery-panel__notice" role="status">Dịch vụ gửi mã qua email hiện chưa khả dụng.</p>}
    {step !== "done" && <form id="login-form" onSubmit={submit} className="recovery-form">
      {step === "email" && <>
        <p className="recovery-form__hint">Nhập email đã đăng ký để nhận mã xác minh gồm 6 chữ số.</p>
        <label>Email <input type="email" autoComplete="email" required value={email} readOnly={busy}
          onChange={event => setEmail(event.target.value)} /></label>
      </>}
      {step === "code" && <>
        <p className="recovery-form__hint" id="recovery-otp-hint">
          Nếu tài khoản có mật khẩu, hãy kiểm tra hộp thư <strong>{email}</strong> để lấy mã xác minh.
        </p>
        <label>Mã xác minh
          <input className="recovery-form__otp" ref={codeInput} inputMode="numeric" autoComplete="one-time-code"
            pattern="[0-9]{6}" required disabled={busy || secondsLeft === 0} value={code}
            placeholder="000000" aria-describedby="recovery-otp-hint"
            onChange={event => { setCode(event.target.value.replace(/\D/g, "").slice(0, 6)); setError(""); }} />
        </label>
        <div className="recovery-form__resend">
          {secondsLeft > 0
            ? <span role="timer">Gửi lại sau {secondsLeft} giây</span>
            : <button type="button" className="login-text-action" disabled={busy} onClick={requestCode}>
              {busy ? "Đang gửi mã…" : "Gửi lại mã"}
            </button>}
          <button type="button" className="login-text-action" disabled={busy} onClick={returnToEmail}>Đổi email</button>
        </div>
      </>}
      {step === "password" && <>
        <p className="recovery-form__hint" role="status">Đã xác minh mã. Bạn có 5 phút để đặt mật khẩu mới.</p>
        <label>Mật khẩu mới <input ref={passwordInput} type="password" autoComplete="new-password" minLength={8} maxLength={128}
          required readOnly={busy} value={password} onChange={event => setPassword(event.target.value)} /></label>
        <label>Xác nhận mật khẩu <input type="password" autoComplete="new-password" minLength={8} maxLength={128}
          required readOnly={busy} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} /></label>
      </>}
      {error && <p className="recovery-form__error" role="alert">{error}</p>}
      <button type="submit" className="login-submit"
        disabled={busy || recoveryEnabled === false || (step === "code" && (secondsLeft === 0 || code.length !== 6))}>
        {step === "email" ? (busy ? "Đang gửi mã…" : "Gửi mã qua email")
          : step === "code" ? (busy ? "Đang xác minh…" : "Xác minh mã")
          : busy ? "Đang lưu…" : "Đặt lại mật khẩu"}
      </button>
    </form>}
    {step === "done" && (
      <div className="recovery-success" role="status">
        <span className="recovery-success__icon" aria-hidden="true"><Icon name="check" size={24} /></span>
        <h2>Đổi mật khẩu thành công</h2>
        <p>Bạn sẽ được đưa về trang đăng nhập sau 3 giây.</p>
      </div>
    )}
    <button type="button" className="login-text-action recovery-panel__back" disabled={busy} onClick={() => onClose(step === "done" ? email.trim() : undefined)}>{step === "done" ? "Đăng nhập ngay" : "Quay lại đăng nhập"}</button>
  </section>;
}
