import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Brand from "../../components/dashboard/Brand";
import Icon from "../../components/ui/Icon";
import ArtworkMotion from "../../components/ui/ArtworkMotion";
import ThemeToggle from "../../components/ui/ThemeToggle";
import loginArtwork from "../../assets/auth/login-aurora.png";
import "./LoginPage.css";
import GoogleAccountButton, { type AuthOptions } from "../../components/ui/GoogleAccountButton";
import PasswordRecovery from "./PasswordRecovery";
import { api } from "../../services/api";
import { UI_PREVIEW } from "../../services/uiPreview";
import { sharedThreadPath, validShareToken } from "../../services/threadSharing";

type LoginValues = { email: string; password: string };
type LoginErrors = Partial<Record<keyof LoginValues, string>>;

const REMEMBERED_EMAIL_KEY = "flux-studio:remembered-login-email";

function readRememberedEmail() {
  try {
    return localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

function rememberEmail(email: string) {
  try {
    if (email) localStorage.setItem(REMEMBERED_EMAIL_KEY, email);
    else localStorage.removeItem(REMEMBERED_EMAIL_KEY);
  } catch {
    // Storage can be disabled by the browser.
  }
}

function validateLogin(values: LoginValues): LoginErrors {
  const errors: LoginErrors = {};
  if (!values.email.trim())
    errors.email = "Vui lòng nhập địa chỉ email.";
  else if (!/^\S+@\S+\.\S+$/.test(values.email.trim()))
    errors.email = "Địa chỉ email chưa đúng định dạng.";
  if (!values.password) errors.password = "Vui lòng nhập mật khẩu.";
  return errors;
}

export default function LoginPage() {
  const [rememberedEmail] = useState(readRememberedEmail);
  const [rememberAccount, setRememberAccount] = useState(Boolean(rememberedEmail));
  const [values, setValues] = useState<LoginValues>({
    email: rememberedEmail,
    password: "",
  });
  const [errors, setErrors] = useState<LoginErrors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [options, setOptions] = useState<AuthOptions>();
  const [recovering, setRecovering] = useState(false);
  const closeRecovery = useCallback((resetEmail?: string) => {
    if (resetEmail) setValues({ email: resetEmail, password: "" });
    setErrors({});
    setFeedback("");
    setRecovering(false);
  }, []);
  useEffect(() => {
    if (UI_PREVIEW) return;
    const request = new AbortController();
    void api<AuthOptions>("/auth/options", { signal: request.signal }).then(setOptions).catch(() => {});
    return () => request.abort();
  }, []);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = recovering ? "Đặt lại mật khẩu — FLUX STUDIO" : "Đăng nhập — FLUX STUDIO";
    return () => {
      document.title = previousTitle;
    };
  }, [recovering]);

  const updateField = (field: keyof LoginValues, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFeedback("");
  };

  const completeLogin = (result: { welcome?: boolean }) => {
      const destination = new URLSearchParams(window.location.hash.slice(1));
      const sharedToken = destination.get("shared") ?? "";
      const threadId = destination.get("thread") ?? "";
      if (validShareToken(sharedToken)) window.location.assign(sharedThreadPath(sharedToken));
      else if (/^[a-f0-9]{24}$/i.test(threadId)) window.location.assign("/app/create/" + threadId);
      else window.location.assign(result.welcome ? "/app?welcome=1" : "/app");
  };

  const submitLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateLogin(values);
    setErrors(nextErrors);
    setFeedback("");
    if (nextErrors.email) {
      emailInput.current?.focus();
      return;
    }
    if (nextErrors.password) {
      passwordInput.current?.focus();
      return;
    }

    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const result = await api<{ welcome?: boolean }>("/auth/login", {
        method: "POST",
        body: JSON.stringify(values),
      });
      if (rememberAccount) rememberEmail(values.email.trim());
      completeLogin(result);
    } catch (error) {
      setFeedback(
        error instanceof Error ? error.message : "Không thể đăng nhập.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="login-page login-page--compact-copy">
      <a className="login-skip-link" href="#login-form">
        {recovering ? "Chuyển đến form đặt lại mật khẩu" : "Chuyển đến form đăng nhập"}
      </a>

      <section
        className="login-showcase"
        aria-labelledby="login-showcase-title"
      >
        <img
          className="login-showcase__art"
          src={loginArtwork}
          alt=""
          fetchPriority="high"
        />
        <ArtworkMotion variant="auth" />
        <div className="login-showcase__scrim" aria-hidden="true" />

        <div className="login-showcase__brand">
          <Brand href="/" />
        </div>
        <div className="login-showcase__story">
          <h2 id="login-showcase-title">
            {"Tạo ảnh từ"} <span>mô tả.</span>
          </h2>
          <p>Viết ý tưởng, chọn phong cách và lưu ảnh vào thư viện của bạn.</p>
        </div>

        <div className="login-showcase__footer">
          <span>Ảnh minh họa</span>
        </div>
      </section>

      <section className="login-panel" aria-labelledby="login-title">
        <div className="login-panel__topbar">
          <ThemeToggle />
          <span className="login-preview">
            <span />
            FLUX STUDIO
          </span>
        </div>

        <div className="login-card">
          <header className="login-heading">
            <h1 id="login-title">{recovering ? "Đặt lại mật khẩu" : "Đăng nhập"}</h1>
            {!recovering && <p>
              {UI_PREVIEW
                ? "Dùng email mẫu và mật khẩu giả để xem thử giao diện."
                : "Tiếp tục tạo ảnh và xem lại tác phẩm đã lưu."}
            </p>}
          </header>

          {recovering ? <PasswordRecovery initialEmail={values.email} recoveryEnabled={options?.recoveryEnabled} onClose={closeRecovery} /> : <>
          <div className="login-google">
            {options?.googleClientId ? (
              <GoogleAccountButton mode="login" clientId={options.googleClientId} onComplete={completeLogin} />
            ) : (
              <>
                <button type="button" className="studio-button studio-button--subtle login-google__unavailable" disabled>
                  Tiếp tục với Google
                </button>
                {options && <p role="status">Đăng nhập Google hiện chưa khả dụng.</p>}
              </>
            )}
            <div className="login-google__divider"><span>hoặc đăng nhập bằng email</span></div>
          </div>
          <form
            className="login-form"
            id="login-form"
            onSubmit={submitLogin}
            noValidate
          >
            <div className="login-field">
              <label htmlFor="login-email">Email</label>
              <div
                className={`login-field__control ${errors.email ? "login-field__control--invalid" : ""}`}
              >
                <span className="login-field__icon">
                  <Icon name="mail" size={18} />
                </span>
                <input
                  ref={emailInput}
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="ban@example.com"
                  value={values.email}
                  onChange={(event) => updateField("email", event.target.value)}
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={
                    errors.email ? "login-email-error" : undefined
                  }
                />
              </div>
              {errors.email && (
                <p
                  className="login-field__error"
                  id="login-email-error"
                  role="alert"
                >
                  <Icon name="info" size={13} />
                  {errors.email}
                </p>
              )}
            </div>

            <div className="login-field">
              <label htmlFor="login-password">Mật khẩu</label>
              <div
                className={`login-field__control ${errors.password ? "login-field__control--invalid" : ""}`}
              >
                <span className="login-field__icon">
                  <Icon name="lock" size={18} />
                </span>
                <input
                  ref={passwordInput}
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Nhập mật khẩu"
                  value={values.password}
                  onChange={(event) =>
                    updateField("password", event.target.value)
                  }
                  aria-invalid={Boolean(errors.password)}
                  aria-describedby={
                    errors.password ? "login-password-error" : undefined
                  }
                />
                <button
                  className="login-password-toggle"
                  type="button"
                  onClick={() => setShowPassword((current) => !current)}
                  aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  aria-pressed={showPassword}
                >
                  <Icon name={showPassword ? "eye-off" : "eye"} size={18} />
                </button>
              </div>
              {errors.password && (
                <p
                  className="login-field__error"
                  id="login-password-error"
                  role="alert"
                >
                  <Icon name="info" size={13} />
                  {errors.password}
                </p>
              )}
            </div>

            <div className="login-form__options">
              <label className="login-remember">
                <input type="checkbox" checked={rememberAccount} disabled={isSubmitting}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setRememberAccount(checked);
                    if (!checked) rememberEmail("");
                  }} />
                Ghi nhớ tài khoản
              </label>
              <button type="button" className="login-text-action" disabled={isSubmitting}
                onClick={() => setRecovering(true)}>Quên mật khẩu?</button>
            </div>

            <button
              className="login-submit"
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
            >
              {isSubmitting ? "Đang đăng nhập…" : "Đăng nhập"}
              <Icon name="arrow" size={19} />
            </button>
            {feedback && (
              <div className="login-feedback" role="status">
                <Icon name="info" size={17} />
                <p>{feedback}</p>
              </div>
            )}
          </form>

          <div className="login-register">
            <span>Chưa có tài khoản?</span>
            <a className="login-register__upcoming" href="/register">
              {"Đăng ký"}
            </a>
          </div>
          </>}
        </div>
      </section>
    </main>
  );
}
