import { useLanguage } from "../services/language";
import { useEffect, useRef, type ReactNode } from "react";
import { useState } from "react";
import { api, type UserProfile } from "../services/api";
import { useResource, type UsageRecord } from "../services/resources";
import { UI_PREVIEW } from "../services/uiPreview";
import Brand from "../components/dashboard/Brand";
import { usePersistentFlag } from "../hooks/usePersistentFlag";
import Icon from "../components/ui/Icon";
import ProfileAvatar from "../components/ui/ProfileAvatar";
import ThemeToggle from "../components/ui/ThemeToggle";
import "./DashboardLayout.css";

type Props = {
  children: ReactNode;
  search: string;
  onSearch: (value: string) => void;
  favoritesOnly: boolean;
  onFavorites: (value: boolean) => void;
  activeItem?: "home" | "create" | "library" | "history" | "settings";
  showSearch?: boolean;
  renderSearchResults?: (close: () => void) => ReactNode;
  profileRefreshKey?: number;
  onPromptGuide?: () => void;
  sidebarUsage?: { data: UsageRecord | null; loading: boolean; error: string };
};
type SidebarProps = Pick<
  Props,
  "favoritesOnly" | "onFavorites" | "activeItem" | "sidebarUsage" | "onPromptGuide"
> & {
  onNavigate?: () => void;
  /** Desktop column only: the rail toggle. The mobile drawer always shows the full menu. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
};

const quotaTime = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });

function SidebarContent({
  favoritesOnly,
  onFavorites,
  activeItem = "home",
  onNavigate,
  collapsed = false,
  onToggleCollapsed,
  onPromptGuide,
  sidebarUsage,
}: SidebarProps) {
  const { t } = useLanguage();
  return (
    <>
      <div className="studio-sidebar__brand">
        <Brand />
        {onToggleCollapsed && (
          <button type="button" className="studio-icon-button studio-sidebar__toggle"
            aria-label={collapsed ? "Mở rộng menu" : "Thu gọn menu"} aria-expanded={!collapsed}
            title={collapsed ? "Mở rộng menu" : "Thu gọn menu"} onClick={onToggleCollapsed}>
            <Icon name="sidebar" size={18} />
          </button>
        )}
      </div>
      <div className="studio-sidebar__label">KHÔNG GIAN CỦA BẠN</div>
      <nav className="studio-nav" aria-label="Điều hướng chính">
        <a
          href="/app"
          data-label={t("Tổng quan", "Overview")}
          className={`studio-nav__item ${activeItem === "home" ? "studio-nav__item--active" : ""}`}
          aria-current={activeItem === "home" ? "page" : undefined}
          onClick={onNavigate}
        >
          <Icon name="home" />
          <span className="studio-nav__label">{t("Tổng quan", "Overview")}</span>
        </a>
        <a
          href="/app/create"
          data-label={t("Tạo ảnh", "Create image")}
          className={`studio-nav__item ${activeItem === "create" ? "studio-nav__item--active" : ""}`}
          aria-current={activeItem === "create" ? "page" : undefined}
          onClick={onNavigate}
        >
          <Icon name="image-plus" />
          <span className="studio-nav__label">{t("Tạo ảnh", "Create image")}</span>
        </a>
        <a
          href="/app/library"
          data-label={t("Thư viện ảnh", "Library")}
          className={`studio-nav__item ${activeItem === "library" && !favoritesOnly ? "studio-nav__item--active" : ""}`}
          aria-current={activeItem === "library" ? "page" : undefined}
          onClick={() => {
            onFavorites(false);
            onNavigate?.();
          }}
        >
          <Icon name="images-stack" />
          <span className="studio-nav__label">{t("Thư viện ảnh", "Library")}</span>
        </a>
        <a
          href="/app/history"
          data-label={t("Lịch sử", "History")}
          className={`studio-nav__item ${activeItem === "history" ? "studio-nav__item--active" : ""}`}
          aria-current={activeItem === "history" ? "page" : undefined}
          onClick={onNavigate}
        >
          <Icon name="history" />
          <span className="studio-nav__label">{t("Lịch sử", "History")}</span>
        </a>
        <a
          href="/app/library?favorite=true"
          data-label={t("Yêu thích", "Favorites")}
          className={`studio-nav__item ${activeItem === "library" && favoritesOnly ? "studio-nav__item--active" : ""}`}
          aria-current={activeItem === "library" && favoritesOnly ? "page" : undefined}
          onClick={onNavigate}
        >
          <Icon name="heart" />
          <span className="studio-nav__label">{t("Yêu thích", "Favorites")}</span>
        </a>
        <a
          href="/app/settings"
          data-label={t("Cài đặt", "Settings")}
          className={`studio-nav__item ${activeItem === "settings" ? "studio-nav__item--active" : ""}`}
          aria-current={activeItem === "settings" ? "page" : undefined}
          onClick={onNavigate}
        >
          <Icon name="settings" />
          <span className="studio-nav__label">{t("Cài đặt", "Settings")}</span>
        </a>
      </nav>
      {((!UI_PREVIEW && activeItem !== "create") || onPromptGuide) && <div className="studio-sidebar__bottom">
        {!UI_PREVIEW && activeItem !== "create" && <section className="studio-sidebar-quota" aria-label="Lượt tạo ảnh hôm nay">
          <div className="studio-sidebar-quota__heading">
            <h2>{t("Lượt hôm nay", "Daily quota")}</h2>
            {sidebarUsage?.data && !sidebarUsage.error && <strong>{sidebarUsage.data.acceptedToday}/{sidebarUsage.data.grantedToday}</strong>}
          </div>
          {sidebarUsage?.data && !sidebarUsage.error ? <>
            {sidebarUsage.data.grantedToday > 0 && <progress className="usage-card__progress"
              data-level={sidebarUsage.data.remainingToday === 0 ? "empty" : sidebarUsage.data.remainingToday <= 3 ? "low" : undefined}
              aria-label={"Lượt đã nhận. Còn " + sidebarUsage.data.remainingToday + " lượt khả dụng"}
              value={Math.min(sidebarUsage.data.acceptedToday, sidebarUsage.data.grantedToday)} max={sidebarUsage.data.grantedToday} />}
            <p>Còn {sidebarUsage.data.remainingToday} lượt khả dụng</p>
            {Number.isFinite(Date.parse(sidebarUsage.data.resetAt)) && <p>Đặt lại lúc {quotaTime.format(new Date(sidebarUsage.data.resetAt))}</p>}
          </> : <p role="status">{sidebarUsage?.loading ? "Đang tải số lượt…" : "Chưa tải được số lượt."}</p>}
        </section>}
        {onPromptGuide && <section className="studio-guide-card">
          <span className="studio-guide-card__icon"><Icon name="lightbulb" size={17} /></span>
          <h2>{t("Viết prompt cho rõ ý", "Write a clear prompt")}</h2>
          <p>{t("Mô tả chủ thể, bối cảnh, ánh sáng và phong cách để FLUX hiểu rõ ý bạn.", "Describe the subject, setting, lighting and style so FLUX can follow your idea.")}</p>
          <button type="button" className="studio-button studio-button--subtle studio-guide-card__button"
            aria-haspopup="dialog" onClick={() => { onNavigate?.(); onPromptGuide(); }}>{t("Hướng dẫn tạo ảnh", "Image generation guide")}</button>
        </section>}
      </div>}
    </>
  );
}

export default function DashboardLayout({
  children,
  search,
  onSearch,
  favoritesOnly,
  onFavorites,
  activeItem = "home",
  showSearch = true,
  renderSearchResults,
  profileRefreshKey = 0,
  onPromptGuide,
  sidebarUsage,
}: Props) {
  const { english, setEnglish, t } = useLanguage();
  const fetchedUsage = useResource<UsageRecord>(sidebarUsage || UI_PREVIEW || activeItem === "create" ? null : "/usage/me");
  const [user, setUser] = useState<UserProfile | null>(null);
  const [accountError, setAccountError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void api<{ user: UserProfile }>("/auth/me", { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setUser(result.user); })
      .catch(() => { if (!controller.signal.aborted) setAccountError("Không tải được hồ sơ."); });
    return () => controller.abort();
  }, [profileRefreshKey]);
  const logout = async () => {
    setLoggingOut(true);
    setAccountError("");
    try {
      await api("/auth/logout", { method: "POST" });
      window.location.replace("/login");
    } catch (error) {
      setAccountError(
        error instanceof Error ? error.message : "Chưa đăng xuất được.",
      );
      setLoggingOut(false);
    }
  };
  const drawer = useRef<HTMLDialogElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchAnchor = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const account = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismissAccount = (event: PointerEvent) => {
      const menu = account.current;
      if (menu?.open && !event.composedPath().includes(menu)) menu.open = false;
    };
    document.addEventListener("pointerdown", dismissAccount, true);
    return () => document.removeEventListener("pointerdown", dismissAccount, true);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        showSearch &&
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        searchInput.current?.focus();
        setSearchOpen(true);
      }
      if (event.key === "Escape" && account.current)
        account.current.open = false;
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showSearch]);
  useEffect(() => {
    if (!searchOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !searchAnchor.current?.contains(event.target)) setSearchOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [searchOpen]);
  const [navCollapsed, setNavCollapsed] = usePersistentFlag("flux.nav.collapsed", false);
  const sidebarProps = {
    onPromptGuide,
    sidebarUsage: sidebarUsage ?? fetchedUsage,
    favoritesOnly,
    onFavorites,
    activeItem,
  };
  return (
    <div className={`studio-shell ${activeItem === "create" ? "studio-shell--create" : navCollapsed ? "studio-shell--rail" : ""}`} id="home">
      <a className="skip-link" href="#main-content">
        Chuyển đến nội dung
      </a>
      {activeItem !== "create" && <aside className="studio-sidebar">
        <SidebarContent {...sidebarProps} collapsed={navCollapsed}
          onToggleCollapsed={() => setNavCollapsed(!navCollapsed)} />
      </aside>}
      <dialog
        className="studio-drawer"
        ref={drawer}
        aria-label="Menu điều hướng"
        onClick={(event) => {
          if (event.target === event.currentTarget) drawer.current?.close();
        }}
      >
        <button
          className="studio-icon-button studio-drawer__close"
          aria-label="Đóng menu"
          onClick={() => drawer.current?.close()}
        >
          <Icon name="close" />
        </button>
        <SidebarContent
          {...sidebarProps}
          onNavigate={() => drawer.current?.close()}
        />
      </dialog>
      <div className="studio-workspace">
        <header className="studio-topbar">
          <button
            className="studio-icon-button studio-menu-toggle"
            aria-label="Mở menu điều hướng"
            onClick={() => drawer.current?.showModal()}
          >
            <Icon name="menu" />
          </button>
          {activeItem === "create" && <>
            <span className="studio-topbar__workspace-title">{t("Tạo ảnh", "Create image")}</span>
            <div className="studio-topbar__navigation"><SidebarContent {...sidebarProps} /></div>
          </>}
          {showSearch && (
            <div className="studio-search-anchor" role="search" ref={searchAnchor}
              onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !searchOpen) return;
                searchInput.current?.focus();
                setSearchOpen(false);
              }}>
              <div className="studio-search">
                <Icon name="search" size={18} />
                <input
                  ref={searchInput}
                  value={search}
                  onFocus={() => setSearchOpen(true)}
                  onClick={() => setSearchOpen(true)}
                  onChange={(event) => { onSearch(event.target.value); setSearchOpen(true); }}
                  maxLength={120}
                  aria-label="Tìm ảnh cảm hứng và ảnh đã lưu"
                  placeholder={t("Tìm ảnh cảm hứng hoặc ảnh đã lưu…", "Search inspiration or saved images…")}
                />
                {search ? (
                  <button
                    className="studio-icon-button"
                    onClick={() => { onSearch(""); searchInput.current?.focus(); }}
                    aria-label="Xóa tìm kiếm"
                  >
                    <Icon name="close" size={15} />
                  </button>
                ) : (
                  <kbd>Ctrl K</kbd>
                )}
              </div>
              {searchOpen && search.trim() && renderSearchResults?.(() => setSearchOpen(false))}
            </div>
          )}
          <div className="studio-topbar__right">
            {activeItem !== "create" && <ThemeToggle />}
            <span className="preview-badge">
              <span className="status-dot" />
              {UI_PREVIEW ? "XEM THỬ UI" : "FLUX STUDIO"}
            </span>
            <span className="studio-topbar__divider" />
            <details className="account-menu" ref={account}>
              <summary
                className="account-menu__trigger"
                aria-label="Thông tin không gian cá nhân"
              >
                <ProfileAvatar className="account-avatar" displayName={user?.displayName ?? null} avatarUrl={user?.avatarUrl} />
                <span className="account-menu__name">
                  <strong title={user?.displayName}>{user?.displayName ?? "Tài khoản"}</strong>
                  <small>{t("Không gian cá nhân", "Personal workspace")}</small>
                </span>
                <Icon name="chevron" size={16} />
              </summary>
              <div className="account-menu__panel">
                <div className="account-menu__identity">
                  <ProfileAvatar className="account-avatar account-menu__avatar" displayName={user?.displayName ?? null} avatarUrl={user?.avatarUrl} />
                  <div className="account-menu__identity-text">
                    <strong title={user?.displayName}>{user?.displayName ?? "Tài khoản"}</strong>
                    <p title={user?.email}>{user?.email}</p>
                  </div>
                  {activeItem === "create" && <ThemeToggle />}
                </div>
                <div className="account-menu__actions">
                <label className="account-menu__action account-menu__language">
                  <Icon name="globe" size={18} />
                  <span>{t("Ngôn ngữ", "Language")}</span>
                  <select value={english ? "en" : "vi"} onChange={(event) => setEnglish(event.target.value === "en")}>
                    <option value="vi" lang="vi">Tiếng Việt</option>
                    <option value="en" lang="en">English</option>
                  </select>
                </label>
                <a className="account-menu__action" href="/app/settings"><Icon name="settings" size={18} /> {t("Cài đặt tài khoản", "Account settings")}</a>
                <button
                  className="account-menu__action account-menu__logout"
                  disabled={loggingOut}
                  onClick={logout}
                >
                  <Icon name="arrow" size={18} />
                  {loggingOut ? t("Đang đăng xuất…", "Signing out…") : t("Đăng xuất", "Sign out")}
                </button>
                </div>
                {accountError && <p className="account-menu__error" role="alert">{accountError}</p>}
              </div>
            </details>
          </div>
        </header>
        <main className="studio-main" id="main-content">
          {children}
        </main>
        {activeItem !== "create" && <footer className="studio-footer">
          <span>FLUX Studio</span>
          <span>Node.js · Express · MongoDB · FLUX API</span>
        </footer>}
      </div>
    </div>
  );
}
