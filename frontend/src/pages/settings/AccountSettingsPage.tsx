import GoogleAccountButton, { type AuthOptions } from "../../components/ui/GoogleAccountButton";
import { useEffect, useRef, useState, type FormEvent } from "react";
import DashboardLayout from "../../layouts/DashboardLayout";
import Icon from "../../components/ui/Icon";
import "./AccountSettingsPage.css";
import { api, type UserProfile } from "../../services/api";
import { useResource } from "../../services/resources";
import ProfileAvatar from "../../components/ui/ProfileAvatar";

type AccountProfile = {
  avatarUrl?: string | null;
  displayName: string | null;
  email: string | null;
};

type UsageData = {
  grantedToday: number | null;
  remainingToday: number | null;
  resetAt: string | null;
};

type SaveStatus = "idle" | "saving" | "success" | "error";

const previewProfile: AccountProfile = {
  displayName: null,
  email: null,
};

const unavailableUsage: UsageData = {
  grantedToday: null,
  remainingToday: null,
  resetAt: null,
};

function validateDisplayName(value: string) {
  const normalized = value.trim();
  if (!normalized) return "Vui lòng nhập tên hiển thị.";
  if (normalized.length > 80) return "Tên hiển thị tối đa 80 ký tự.";
  return "";
}

function formatResetTime(resetAt: string | null) {
  if (!resetAt) return "Chưa có dữ liệu";
  const date = new Date(resetAt);
  if (Number.isNaN(date.getTime())) return "Chưa có dữ liệu";
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(date);
}

function ProfileSkeleton({
  label = "Đang tải thông tin tài khoản",
}: {
  label?: string;
}) {
  return (
    <div className="settings-skeleton" aria-label={label} role="status">
      <span className="settings-skeleton__line settings-skeleton__line--wide" />
      <span className="settings-skeleton__line" />
      <span className="settings-skeleton__field" />
      <span className="settings-skeleton__field" />
    </div>
  );
}

function UsageLimitsCard({
  usage = unavailableUsage,
  loading = false,
}: {
  usage?: UsageData;
  loading?: boolean;
}) {
  return (
    <section
      className="settings-card usage-limits-card"
      aria-labelledby="usage-limits-title"
    >
      <div className="settings-card__heading">
        <div>
          <span className="section-eyebrow">HẠN MỨC SỬ DỤNG</span>
          <h2 id="usage-limits-title">Hạn mức sử dụng</h2>
        </div>
        <span className="settings-card__icon" aria-hidden="true">
          <Icon name="bolt" size={17} />
        </span>
      </div>
      <p className="settings-card__description">
        Theo dõi số lượt được cấp và thời điểm hạn mức được đặt lại.
      </p>
      {loading ? (
        <ProfileSkeleton label="Đang tải thông tin hạn mức" />
      ) : (
        <dl className="usage-list">
          <div className="usage-list__item">
            <dt>Lượt được cấp hôm nay</dt>
            <dd>{usage.grantedToday ?? "Chưa có dữ liệu"}</dd>
          </div>
          <div className="usage-list__item">
            <dt>Lượt còn lại</dt>
            <dd>{usage.remainingToday ?? "Chưa có dữ liệu"}</dd>
          </div>
          <div className="usage-list__item">
            <dt>Thời điểm đặt lại hạn mức</dt>
            <dd>{formatResetTime(usage.resetAt)}</dd>
          </div>
        </dl>
      )}
      <div className="settings-info-note" role="note">
        <Icon name="info" size={16} />
        <p>
          {loading
            ? "Đang tải thông tin hạn mức."
            : "Hạn mức do backend quản lý; tạo ảnh chỉ khả dụng sau khi cấu hình dịch vụ."}
        </p>
      </div>
    </section>
  );
}

export default function AccountSettingsPage() {
  const [profile, setProfile] = useState<AccountProfile>(previewProfile);
  const [displayName, setDisplayName] = useState(
    previewProfile.displayName ?? "",
  );
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveMessage, setSaveMessage] = useState("");
  const [options, setOptions] = useState<AuthOptions>();
  const [linking, setLinking] = useState(false);
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    void api<AuthOptions>("/auth/options", { signal: request.signal }).then(setOptions).catch(() => {});
    return () => request.abort();
  }, []);
  const [editing, setEditing] = useState(false);
  const [profileRefreshKey, setProfileRefreshKey] = useState(0);
  const editButton = useRef<HTMLButtonElement>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [avatarMessage, setAvatarMessage] = useState("");
  const [avatarError, setAvatarError] = useState(false);
  useEffect(() => {
    if (!avatarMessage || avatarError) return;
    const timer = window.setTimeout(() => setAvatarMessage(""), 2000);
    return () => window.clearTimeout(timer);
  }, [avatarMessage, avatarError]);
  const avatarInput = useRef<HTMLInputElement>(null);
  const avatarControl = useRef<HTMLDivElement>(null);
  const avatarButton = useRef<HTMLButtonElement>(null);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const avatarInFlight = useRef(false);
  useEffect(() => {
    if (!avatarMenuOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !avatarControl.current?.contains(event.target)) setAvatarMenuOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [avatarMenuOpen]);
  useEffect(() => {
    if (!avatarFile) { setAvatarPreview(null); return; }
    const url = URL.createObjectURL(avatarFile); setAvatarPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [avatarFile]);
  const saveAvatar = async (file: File | null) => {
    if (avatarInFlight.current || saveStatus === "saving") return;
    avatarInFlight.current = true; setAvatarSaving(true); setAvatarMessage(""); setAvatarError(false);
    try {
      const result = await api<{ user: UserProfile }>("/users/me/avatar", file
        ? { method: "PUT", headers: { "Content-Type": file.type }, body: file }
        : { method: "DELETE" });
      setProfile(result.user); setProfileRefreshKey(value => value + 1); setAvatarFile(null);
      if (avatarInput.current) avatarInput.current.value = "";
      setAvatarMessage(file ? "Đã cập nhật ảnh đại diện." : "Đã gỡ ảnh đại diện.");
    } catch (error) {
      setAvatarError(true); setAvatarMessage(error instanceof Error ? error.message : "Không cập nhật được ảnh đại diện.");
    } finally { avatarInFlight.current = false; setAvatarSaving(false); }
  };
  const displayNameInput = useRef<HTMLInputElement>(null);
  const account = useResource<{ user: UserProfile }>("/auth/me");
  const usage = useResource<UsageData>("/usage/me");
  useEffect(() => {
    if (account.data) {
      setProfile(account.data.user);
      setDisplayName(account.data.user.displayName);
    }
  }, [account.data]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Cài đặt tài khoản — FLUX STUDIO";
    return () => {
      document.title = previousTitle;
    };
  }, []);

  const normalizedDisplayName = displayName.trim();
  const validationError = validateDisplayName(displayName);
  const visibleValidationError =
    validationError && (touched || submitted) ? validationError : "";
  const originalDisplayName = profile.displayName?.trim() ?? "";
  const isDirty = normalizedDisplayName !== originalDisplayName;
  const canSave = Boolean(
    editing &&
    !avatarSaving &&
    profile.displayName &&
    !validationError &&
    isDirty &&
    saveStatus !== "saving",
  );

  const handleDisplayNameChange = (value: string) => {
    if (!editing || saveStatus === "saving") return;
    setDisplayName(value);
    setTouched(true);
    setSaveStatus("idle");
    setSaveMessage("");
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    setSaveMessage("");

    if (!editing || avatarSaving || saveStatus === "saving" || !isDirty) return;
    if (validationError || !profile.displayName) {
      displayNameInput.current?.focus();
      return;
    }

    setSaveStatus("saving");
    try {
      const result = await api<{ user: UserProfile }>("/users/me", {
        method: "PATCH",
        body: JSON.stringify({ displayName: normalizedDisplayName }),
      });
      setProfile(result.user);
      setDisplayName(result.user.displayName);
      setProfileRefreshKey(value => value + 1);
      setEditing(false);
      setSaveStatus("success");
      setSaveMessage("Đã lưu hồ sơ.");
      requestAnimationFrame(() => editButton.current?.focus());
    } catch (error) {
      setSaveStatus("error");
      setSaveMessage(
        error instanceof Error ? error.message : "Không lưu được hồ sơ.",
      );
    }
  };

  return (
    <DashboardLayout
      search=""
      onSearch={() => undefined}
      favoritesOnly={false}
      onFavorites={() => undefined}
      activeItem="settings"
      showSearch={false}
      profileRefreshKey={profileRefreshKey}
    >
      <div className="settings-page">
        <header className="settings-header">
          <div>
            <span className="section-eyebrow">CÀI ĐẶT TÀI KHOẢN</span>
            <h1>Cài đặt tài khoản</h1>
            <p>Đổi tên hiển thị, cập nhật ảnh đại diện và xem email đăng nhập.</p>
          </div>
        </header>

        {account.error && <div role="alert" className="settings-load-error"><p>{account.error}</p>
          <button type="button" className="studio-button studio-button--subtle" onClick={account.reload}>Tải lại hồ sơ</button>
        </div>}
        {usage.error && <p role="alert">{usage.error}</p>}
        <div className="settings-grid">
          <section
            className="settings-card profile-card"
            aria-labelledby="profile-card-title"
          >
            <div className="settings-card__heading">
              <div>
                <span className="section-eyebrow">HỒ SƠ</span>
                <h2 id="profile-card-title">Thông tin cá nhân</h2>
              </div>
              <span className="settings-card__icon" aria-hidden="true">
                <Icon name="settings" size={17} />
              </span>
            </div>
            {options?.googleClientId && <div>
              {linked ? <p role="status">Đã liên kết tài khoản Google.</p> : linking ?
                <GoogleAccountButton mode="link" clientId={options.googleClientId} onComplete={() => setLinked(true)} /> :
                <button type="button" className="studio-button studio-button--subtle" onClick={() => setLinking(true)}>Liên kết Google</button>}
            </div>}
            <p className="settings-card__description">
              Cập nhật tên hiển thị và xem thông tin tài khoản.
            </p>

            <div className="settings-preview-note" role="note">
              <Icon name="info" size={16} />
              <p>Thông tin được lấy từ tài khoản đang đăng nhập.</p>
            </div>

            {account.loading && !profile.displayName ? <ProfileSkeleton /> : <>
            <div className="profile-identity">
              <div className="settings-avatar-control" ref={avatarControl}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setAvatarMenuOpen(false);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && avatarMenuOpen) {
                    event.preventDefault();
                    setAvatarMenuOpen(false);
                    avatarButton.current?.focus();
                  }
                }}>
                <button ref={avatarButton} type="button" className="settings-avatar-trigger"
                  aria-label={profile.avatarUrl ? "Thao tác ảnh đại diện" : "Chọn ảnh đại diện"}
                  aria-expanded={profile.avatarUrl ? avatarMenuOpen : undefined}
                  aria-controls={avatarMenuOpen ? "settings-avatar-menu" : undefined}
                  disabled={!profile.displayName || avatarSaving || saveStatus === "saving"}
                  onClick={() => {
                    if (profile.avatarUrl) setAvatarMenuOpen(!avatarMenuOpen);
                    else avatarInput.current?.click();
                  }}>
                  <ProfileAvatar className="settings-avatar" displayName={profile.displayName} avatarUrl={avatarPreview ?? profile.avatarUrl} />
                  <span className="settings-avatar-badge"><Icon name="camera" size={15} /></span>
                </button>
                {avatarMenuOpen && (
                  <div id="settings-avatar-menu" className="settings-avatar-menu" aria-label="Thao tác ảnh đại diện">
                    <button type="button" className="studio-button studio-button--subtle" onClick={() => {
                      avatarButton.current?.focus();
                      setAvatarMenuOpen(false);
                      avatarInput.current?.click();
                    }}><Icon name="camera" size={16} />Đổi ảnh đại diện</button>
                    <button type="button" className="studio-button studio-button--subtle settings-avatar-remove" onClick={() => {
                      setAvatarMenuOpen(false);
                      void saveAvatar(null).finally(() => requestAnimationFrame(() => avatarButton.current?.focus()));
                    }}><Icon name="trash" size={16} />Gỡ ảnh đại diện</button>
                  </div>
                )}
              </div>
              <div className="profile-identity__copy">
                <strong>{profile.displayName ?? "Chưa có tên hiển thị"}</strong>
                {avatarFile && <span>Ảnh xem trước · Chưa lưu</span>}
              </div>
            </div>

            <div className="settings-avatar-upload">
              <input ref={avatarInput} hidden id="settings-avatar-file" type="file" accept="image/png,image/jpeg,image/webp"
                disabled={!profile.displayName || avatarSaving || saveStatus === "saving"}
                aria-describedby={avatarFile ? "settings-avatar-hint" : undefined}
                onChange={event => {
                  const file = event.target.files?.[0]; setAvatarMessage(""); setAvatarError(false);
                  if (!file) { setAvatarFile(null); return; }
                  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || !file.size || file.size > 2 * 1024 * 1024) {
                    setAvatarFile(null); event.target.value = ""; setAvatarError(true); setAvatarMessage("Chọn ảnh PNG, JPEG hoặc WebP tối đa 2 MB."); return;
                  }
                  setAvatarFile(file);
                }} />
              {avatarFile && <p id="settings-avatar-hint">PNG, JPEG hoặc WebP tĩnh, tối đa 2 MB và 4096 px mỗi chiều.</p>}
              {avatarFile && <div className="settings-avatar-actions">
                <button type="button" className="studio-button studio-button--primary" disabled={avatarSaving || saveStatus === "saving"} aria-busy={avatarSaving} onClick={() => void saveAvatar(avatarFile)}>
                  {avatarSaving ? "Đang lưu ảnh…" : "Lưu ảnh đại diện"}
                </button>
                <button type="button" className="studio-button studio-button--subtle" disabled={avatarSaving} onClick={() => { setAvatarFile(null); setAvatarMessage(""); if (avatarInput.current) avatarInput.current.value = ""; }}>Hủy chọn ảnh</button>
              </div>}
              {avatarError && avatarMessage && <p role="alert" className="settings-field__error">{avatarMessage}</p>}
            </div>
            {!avatarError && avatarMessage && (
              <div className="settings-avatar-toast" role="status">
                <Icon name="check" size={17} />{avatarMessage}
              </div>
            )}

            <form className="settings-form" onSubmit={handleSubmit} noValidate>
              <div className="settings-field">
                <label htmlFor="settings-display-name">Tên hiển thị</label>
                <div
                  className={`settings-field__control ${visibleValidationError ? "settings-field__control--invalid" : ""}`}
                >
                  <input
                    ref={displayNameInput}
                    id="settings-display-name"
                    name="displayName"
                    type="text"
                    autoComplete="name"
                    placeholder="Nhập tên hiển thị của bạn"
                    value={displayName}
                    readOnly={!editing}
                    onChange={(event) =>
                      handleDisplayNameChange(event.target.value)
                    }
                    onBlur={() => setTouched(true)}
                    aria-invalid={Boolean(visibleValidationError)}
                    aria-describedby={
                      visibleValidationError
                        ? "settings-display-name-error"
                        : "settings-display-name-hint"
                    }
                    disabled={!profile.displayName || saveStatus === "saving"}
                  />
                  <button ref={editButton} type="button" className="studio-icon-button settings-edit"
                    aria-label="Đổi tên hiển thị" title="Đổi tên hiển thị"
                    disabled={!profile.displayName || editing || avatarSaving || saveStatus === "saving"}
                    onClick={() => {
                      setEditing(true); setSaveStatus("idle"); setSaveMessage(""); setTouched(false); setSubmitted(false);
                      requestAnimationFrame(() => displayNameInput.current?.focus());
                    }}>
                    <Icon name="pencil" size={17} />
                  </button>
                </div>
                {visibleValidationError ? (
                  <p
                    className="settings-field__error"
                    id="settings-display-name-error"
                    role="alert"
                  >
                    <Icon name="info" size={13} />
                    {visibleValidationError}
                  </p>
                ) : (
                  <p
                    className="settings-field__hint"
                    id="settings-display-name-hint"
                  >
                    Tên sẽ được chuẩn hóa khoảng trắng ở đầu và cuối khi lưu.
                  </p>
                )}
              </div>

              <div className="settings-field">
                <label htmlFor="settings-email">Địa chỉ email</label>
                <div className="settings-field__control settings-field__control--readonly">
                  <span className="settings-field__icon" aria-hidden="true">
                    <Icon name="mail" size={17} />
                  </span>
                  <input
                    id="settings-email"
                    name="email"
                    type="email"
                    value={profile.email ?? "Chưa có tài khoản kết nối"}
                    readOnly
                    aria-readonly="true"
                    aria-describedby="settings-email-hint"
                  />
                  <span className="settings-readonly-badge">Chỉ đọc</span>
                </div>
                <p className="settings-field__hint" id="settings-email-hint">
                  Email này dùng để đăng nhập.
                </p>
              </div>

              <div className="settings-form__footer">
                {editing ? <>
                <button
                  className="studio-button studio-button--primary settings-save"
                  type="submit"
                  disabled={!canSave}
                  aria-busy={saveStatus === "saving"}
                >
                  {saveStatus === "saving" ? (
                    <span className="settings-spinner" aria-hidden="true" />
                  ) : (
                    <Icon name="check" size={16} />
                  )}
                  {saveStatus === "saving" ? "Đang lưu…" : "Lưu thay đổi"}
                </button>
                <button type="button" className="studio-button studio-button--subtle" disabled={saveStatus === "saving"}
                  onClick={() => {
                    setDisplayName(profile.displayName ?? ""); setEditing(false); setTouched(false); setSubmitted(false);
                    setSaveStatus("idle"); setSaveMessage(""); requestAnimationFrame(() => editButton.current?.focus());
                  }}>Hủy chỉnh sửa</button>
                </> : null}
              </div>
              {saveMessage && (
                <div
                  className={`settings-feedback settings-feedback--${saveStatus}`}
                  role={saveStatus === "error" ? "alert" : "status"}
                  aria-live="polite"
                >
                  <Icon
                    name={saveStatus === "success" ? "check" : "info"}
                    size={16}
                  />
                  <p>{saveMessage}</p>
                </div>
              )}
            </form>
            </>}
          </section>

          <UsageLimitsCard
            usage={usage.data ?? unavailableUsage}
            loading={usage.loading}
          />
        </div>
      </div>
    </DashboardLayout>
  );
}
