import { useEffect, useRef, useState, type FormEvent } from "react";
import Brand from "../../components/dashboard/Brand";
import Icon from "../../components/ui/Icon";
import ArtworkMotion from "../../components/ui/ArtworkMotion";
import ThemeToggle from "../../components/ui/ThemeToggle";
import loginArtwork from "../../assets/auth/login-aurora.png";
import "./LoginPage.css";
import "./RegisterPage.css";
import { useLanguage } from "../../services/language";
import { api, ApiError } from "../../services/api";
import { UI_PREVIEW } from "../../services/uiPreview";

type RegisterField = "fullName" | "email" | "password" | "confirmPassword";
type RegisterValues = Record<RegisterField, string>;
type RegisterErrors = Partial<Record<RegisterField, string>>;

const initialValues: RegisterValues = {
  fullName: "",
  email: "",
  password: "",
  confirmPassword: "",
};

function validateRegister(values: RegisterValues, t: ReturnType<typeof useLanguage>["t"]): RegisterErrors {
  const errors: RegisterErrors = {};
  const fullName = values.fullName.trim();

  if (!fullName) errors.fullName = t("Vui lòng nhập họ và tên.", "Enter your full name.");
  else if (fullName.length > 80)
    errors.fullName = t("Tên hiển thị tối đa 80 ký tự.", "Your display name can be up to 80 characters.");

  if (!values.email.trim())
    errors.email = t("Vui lòng nhập địa chỉ email của bạn.", "Enter your email address.");
  else if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) {
    errors.email = t("Địa chỉ email chưa đúng định dạng.", "Enter a valid email address.");
  }

  if (!values.password) errors.password = t("Vui lòng tạo mật khẩu.", "Create a password.");
  else if (values.password.length > 128)
    errors.password = t("Mật khẩu tối đa 128 ký tự.", "Your password can be up to 128 characters.");
  else if (values.password.length < 8)
    errors.password = t("Mật khẩu cần có ít nhất 8 ký tự.", "Your password must be at least 8 characters.");

  if (!values.confirmPassword)
    errors.confirmPassword = t("Vui lòng xác nhận mật khẩu.", "Confirm your password.");
  else if (values.confirmPassword !== values.password) {
    errors.confirmPassword = t("Mật khẩu xác nhận chưa khớp.", "The passwords do not match.");
  }

  return errors;
}

function firstInvalidField(errors: RegisterErrors): RegisterField | undefined {
  return (
    ["fullName", "email", "password", "confirmPassword"] as RegisterField[]
  ).find((field) => Boolean(errors[field]));
}

export default function RegisterPage() {
  const { english, t } = useLanguage();
  const [values, setValues] = useState<RegisterValues>(initialValues);
  const [touched, setTouched] = useState<
    Partial<Record<RegisterField, boolean>>
  >({});
  const [submitted, setSubmitted] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState("");
  const fieldRefs = useRef<
    Partial<Record<RegisterField, HTMLInputElement | null>>
  >({});

  useEffect(() => {
    const previousTitle = document.title;
    document.title = english ? "Create an account — FLUX STUDIO" : "Đăng ký — FLUX STUDIO";
    return () => {
      document.title = previousTitle;
    };
  }, [english]);

  const errors = validateRegister(values, t);
  const isVisibleError = (field: RegisterField) =>
    Boolean(errors[field] && (submitted || touched[field]));

  const updateField = (field: RegisterField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setTouched((current) => ({ ...current, [field]: true }));
    setFeedback("");
  };

  const markTouched = (field: RegisterField) => {
    setTouched((current) => ({ ...current, [field]: true }));
  };

  const submitRegister = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    setFeedback("");

    const nextErrors = validateRegister(values, t);
    const invalidField = firstInvalidField(nextErrors);
    if (invalidField) {
      fieldRefs.current[invalidField]?.focus();
      return;
    }

    if (isSubmitting) return;
    if (UI_PREVIEW) {
      setFeedback(t("Xem thử giao diện: chưa tạo hoặc lưu tài khoản. Bạn có thể sang Đăng nhập để vào Dashboard; không cần tài khoản thật.", "This is a preview. You can continue to Sign in using sample details."));
      return;
    }
    setIsSubmitting(true);
    try {
      await api("/auth/register", {
        method: "POST",
        body: JSON.stringify({
          displayName: values.fullName.trim(),
          email: values.email,
          password: values.password,
        }),
      });
      window.location.assign("/login");
    } catch (error) {
      setFeedback(
        error instanceof ApiError && error.code === "EMAIL_IN_USE"
          ? t("Email đã được sử dụng.", "This email address is already in use.")
          : english ? "Could not create your account. Please try again."
            : error instanceof Error ? error.message : "Không thể đăng ký.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="login-page login-page--compact-copy register-page">
      <a className="login-skip-link" href="#register-form">
        {t("Chuyển đến form đăng ký", "Skip to registration form")}
      </a>

      <section
        className="login-showcase register-showcase"
        aria-labelledby="register-showcase-title"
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
          <h2 id="register-showcase-title">
            {t("Tạo ảnh từ", "Create images from")} <span>{t("mô tả.", "prompts.")}</span>
          </h2>
          <p>{t("Viết ý tưởng, chọn phong cách và lưu ảnh vào thư viện của bạn.", "Describe your idea, choose a style, and save images to your library.")}</p>
        </div>

        <div className="login-showcase__footer">
          <span>{t("Ảnh minh họa", "Illustration")}</span>
        </div>
      </section>

      <section
        className="login-panel register-panel"
        aria-labelledby="register-title"
      >
        <div className="login-panel__topbar">
          <ThemeToggle />
          <span className="login-preview">
            <span />
            FLUX STUDIO
          </span>
        </div>

        <div className="register-card">
          <header className="login-heading register-heading">
            <h1 id="register-title">{t("Tạo tài khoản", "Create an account")}</h1>
            <p>{t("Tạo ảnh từ mô tả và lưu tác phẩm vào thư viện cá nhân.", "Create images from prompts and save them to your library.")}</p>
          </header>

          <form
            className="register-form"
            id="register-form"
            onSubmit={submitRegister}
            noValidate
          >
            <RegisterField
              field="fullName"
              label={t("Họ và tên", "Full name")}
              placeholder={t("Nhập họ và tên", "Enter your full name")}
              type="text"
              icon="sparkles"
              value={values.fullName}
              error={isVisibleError("fullName") ? errors.fullName : undefined}
              inputRef={(element) => {
                fieldRefs.current.fullName = element;
              }}
              onChange={updateField}
              onBlur={markTouched}
            />
            <RegisterField
              field="email"
              label="Email"
              placeholder={t("ban@example.com", "you@example.com")}
              type="email"
              icon="mail"
              value={values.email}
              error={isVisibleError("email") ? errors.email : undefined}
              inputMode="email"
              inputRef={(element) => {
                fieldRefs.current.email = element;
              }}
              onChange={updateField}
              onBlur={markTouched}
            />
            <PasswordField
              field="password"
              label={t("Mật khẩu", "Password")}
              placeholder={t("Tạo mật khẩu", "Create a password")}
              value={values.password}
              error={isVisibleError("password") ? errors.password : undefined}
              visible={showPassword}
              inputRef={(element) => {
                fieldRefs.current.password = element;
              }}
              onToggle={() => setShowPassword((current) => !current)}
              onChange={updateField}
              onBlur={markTouched}
            />
            <PasswordField
              field="confirmPassword"
              label={t("Xác nhận mật khẩu", "Confirm password")}
              placeholder={t("Nhập lại mật khẩu", "Re-enter your password")}
              value={values.confirmPassword}
              error={
                isVisibleError("confirmPassword")
                  ? errors.confirmPassword
                  : undefined
              }
              visible={showConfirmPassword}
              inputRef={(element) => {
                fieldRefs.current.confirmPassword = element;
              }}
              onToggle={() => setShowConfirmPassword((current) => !current)}
              onChange={updateField}
              onBlur={markTouched}
            />

            <button
              className="login-submit register-submit"
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
            >
              {isSubmitting ? t("Đang chuẩn bị...", "Creating your account\u2026") : t("Tạo tài khoản", "Create an account")}
              <Icon name="arrow" size={19} />
            </button>
            {feedback && (
              <div className="login-feedback" role="status" aria-live="polite">
                <Icon name="info" size={17} />
                <p>{feedback}</p>
              </div>
            )}
          </form>

          <div className="login-register register-login">
            <span>{t("Đã có tài khoản?", "Already have an account?")}</span>
            <a className="login-register__upcoming register-login-link" href="/login">
              {t("Đăng nhập", "Sign in")}
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}

function RegisterField({
  field,
  label,
  placeholder,
  type,
  icon,
  value,
  error,
  inputMode,
  inputRef,
  onChange,
  onBlur,
}: {
  field: RegisterField;
  label: string;
  placeholder: string;
  type: string;
  icon: "mail" | "sparkles";
  value: string;
  error?: string;
  inputMode?: "email";
  inputRef: (element: HTMLInputElement | null) => void;
  onChange: (field: RegisterField, value: string) => void;
  onBlur: (field: RegisterField) => void;
}) {
  const errorId = `register-${field}-error`;
  return (
    <div className="login-field">
      <label htmlFor={`register-${field}`}>{label}</label>
      <div
        className={`login-field__control ${error ? "login-field__control--invalid" : ""}`}
      >
        <span className="login-field__icon">
          <Icon name={icon} size={18} />
        </span>
        <input
          ref={inputRef}
          id={`register-${field}`}
          name={field}
          type={type}
          autoComplete={field === "email" ? "email" : "name"}
          inputMode={inputMode}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(field, event.target.value)}
          onBlur={() => onBlur(field)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
        />
      </div>
      {error && (
        <p className="login-field__error" id={errorId} role="alert">
          <Icon name="info" size={13} />
          {error}
        </p>
      )}
    </div>
  );
}

function PasswordField({
  field,
  label,
  placeholder,
  value,
  error,
  visible,
  inputRef,
  onToggle,
  onChange,
  onBlur,
}: {
  field: "password" | "confirmPassword";
  label: string;
  placeholder: string;
  value: string;
  error?: string;
  visible: boolean;
  inputRef: (element: HTMLInputElement | null) => void;
  onToggle: () => void;
  onChange: (field: RegisterField, value: string) => void;
  onBlur: (field: RegisterField) => void;
}) {
  const { t } = useLanguage();
  const passwordHintId = field === "password" ? "register-password-hint" : undefined;
  const errorId = `register-${field}-error`;
  return (
    <div className="login-field">
      <label htmlFor={`register-${field}`}>{label}</label>
      <div
        className={`login-field__control ${error ? "login-field__control--invalid" : ""}`}
      >
        <span className="login-field__icon">
          <Icon name="lock" size={18} />
        </span>
        <input
          ref={inputRef}
          id={`register-${field}`}
          name={field}
          type={visible ? "text" : "password"}
          autoComplete="new-password"
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(field, event.target.value)}
          onBlur={() => onBlur(field)}
          aria-invalid={Boolean(error)}
          aria-describedby={[passwordHintId, error ? errorId : undefined].filter(Boolean).join(" ") || undefined}
        />
        <button
          className="login-password-toggle"
          type="button"
          onClick={onToggle}
          aria-label={
            (visible ? t("Ẩn", "Hide") : t("Hiện", "Show")) + " " + label.toLocaleLowerCase()
          }
          aria-pressed={visible}
        >
          <Icon name={visible ? "eye-off" : "eye"} size={18} />
        </button>
      </div>
      {passwordHintId && (
        <p className="register-password-hint" id={passwordHintId}>
          {t("Dùng từ 8 đến 128 ký tự.", "Use 8 to 128 characters.")}
        </p>
      )}
      {error && (
        <p className="login-field__error" id={errorId} role="alert">
          <Icon name="info" size={13} />
          {error}
        </p>
      )}
    </div>
  );
}
