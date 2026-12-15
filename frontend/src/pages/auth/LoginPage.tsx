import { useEffect, useRef, useState, type FormEvent } from "react";
import Brand from "../../components/dashboard/Brand";
import Icon from "../../components/ui/Icon";
import ArtworkMotion from "../../components/ui/ArtworkMotion";
import ThemeToggle from "../../components/ui/ThemeToggle";
import loginArtwork from "../../assets/auth/login-aurora.png";
import "./LoginPage.css";
import { api, ApiError } from "../../services/api";
import { useLanguage } from "../../services/language";
import { UI_PREVIEW } from "../../services/uiPreview";

type LoginValues = { email: string; password: string };
type LoginErrors = Partial<Record<keyof LoginValues, string>>;

function validateLogin(values: LoginValues, t: ReturnType<typeof useLanguage>["t"]): LoginErrors {
  const errors: LoginErrors = {};
  if (!values.email.trim())
    errors.email = t("Vui lòng nhập địa chỉ email.", "Enter your email address.");
  else if (!/^\S+@\S+\.\S+$/.test(values.email.trim()))
    errors.email = t("Địa chỉ email chưa đúng định dạng.", "Enter a valid email address.");
  if (!values.password) errors.password = t("Vui lòng nhập mật khẩu.", "Enter your password.");
  return errors;
}

export default function LoginPage() {
  const { english, t } = useLanguage();
  const [values, setValues] = useState<LoginValues>({
    email: "",
    password: "",
  });
  const [errors, setErrors] = useState<LoginErrors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = english ? "Sign in — FLUX STUDIO" : "Đăng nhập — FLUX STUDIO";
    return () => {
      document.title = previousTitle;
    };
  }, [english]);

  const updateField = (field: keyof LoginValues, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFeedback("");
  };

  const submitLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateLogin(values, t);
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
      window.location.assign(result.welcome ? "/app?welcome=1" : "/app");
    } catch (error) {
      setFeedback(
        english
          ? error instanceof ApiError && error.code === "INVALID_CREDENTIALS"
            ? "Incorrect email address or password."
            : "Could not sign in. Please try again."
          : error instanceof Error ? error.message : "Không thể đăng nhập.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="login-page login-page--compact-copy">
      <a className="login-skip-link" href="#login-form">
        {t("Chuyển đến form đăng nhập", "Skip to sign-in form")}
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
            {t("Tạo ảnh từ", "Create images from")} <span>{t("mô tả.", "prompts.")}</span>
          </h2>
          <p>{t("Viết ý tưởng, chọn phong cách và lưu ảnh vào thư viện của bạn.", "Describe your idea, choose a style, and save images to your library.")}</p>
        </div>

        <div className="login-showcase__footer">
          <span>{t("Ảnh minh họa", "Illustration")}</span>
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
            <h1 id="login-title">{t("Đăng nhập", "Sign in")}</h1>
            <p>
              {UI_PREVIEW
                ? t("Dùng email mẫu và mật khẩu giả để xem thử giao diện.", "Use a sample email and a dummy password to preview the interface.")
                : t("Tiếp tục tạo ảnh và xem lại tác phẩm đã lưu.", "Keep creating images and revisit your saved work.")}
            </p>
          </header>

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
                  placeholder={t("ban@example.com", "you@example.com")}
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
              <label htmlFor="login-password">{t("Mật khẩu", "Password")}</label>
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
                  placeholder={t("Nhập mật khẩu", "Enter your password")}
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
                  aria-label={showPassword ? t("Ẩn mật khẩu", "Hide password") : t("Hiện mật khẩu", "Show password")}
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

            <button
              className="login-submit"
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
            >
              {isSubmitting ? t("Đang đăng nhập…", "Signing in…") : t("Đăng nhập", "Sign in")}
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
            <span>{t("Chưa có tài khoản?", "New to FLUX Studio?")}</span>
            <a className="login-register__upcoming" href="/register">
              {t("Đăng ký", "Create an account")}
            </a>
          </div>

        </div>
      </section>
    </main>
  );
}
