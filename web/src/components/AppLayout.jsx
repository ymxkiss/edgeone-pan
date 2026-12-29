import {
  ChevronsUpDown,
  Cloud,
  FolderOpen,
  HardDrive,
  KeyRound,
  LogIn,
  LogOut,
  PanelLeft,
  Settings,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation } from "react-router-dom";
import { ChangePasswordDialog } from "@/components/ChangePasswordDialog";
import { LanguageToggle } from "@/components/LanguageToggle";
import { ThemeToggle } from "@/components/ThemeToggle";
import { buttonClass, Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { FullPageSpinner } from "@/components/ui/misc";
import { useAuth } from "@/context/AuthContext";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

function NavGroup({ label, items, onNavigate }) {
  const { pathname } = useLocation();
  return (
    <div className="px-3 py-1">
      <div className="mb-1 px-2 text-xs font-medium text-muted-foreground/80">{label}</div>
      <nav className="grid gap-0.5">
        {items.map((item) => {
          const active = pathname === item.to || pathname.startsWith(item.to + "/");
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              className={cn(
                "flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium transition-colors [&_svg]:size-4 [&_svg]:shrink-0",
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
              )}
            >
              {item.icon}
              <span className="truncate">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}

function UserMenu() {
  const { user, info, signOut } = useAuth();
  const [pwOpen, setPwOpen] = useState(false);
  if (!user) return null;

  if (user.role === "guest") {
    return (
      <div className="px-3 pb-3">
        <Link to="/login" className={buttonClass({ variant: "outline", className: "w-full justify-start" })}>
          <LogIn />
          {t("登录")}
        </Link>
      </div>
    );
  }

  const copyWebdav = async () => {
    const url = `${window.location.origin}/dav/`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("WebDAV 地址已复制，用户名和密码与网页登录相同"));
    } catch {
      toast.error(url);
    }
  };

  return (
    <div className="border-t p-2">
      <Menu
        align="start"
        className="w-56"
        trigger={
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-2 rounded-md p-2 text-left transition-colors hover:bg-sidebar-accent"
          >
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground uppercase">
              {user.username.slice(0, 1)}
            </div>
            <div className="grid min-w-0 flex-1 text-sm leading-tight">
              <span className="truncate font-medium">{user.username}</span>
              <span className="truncate text-xs text-muted-foreground">
                {user.role === "admin" ? t("管理员") : t("用户")}
              </span>
            </div>
            <ChevronsUpDown className="size-4 text-muted-foreground" />
          </button>
        }
      >
        {(close) => (
          <>
            <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">{user.username}</div>
            <MenuSeparator />
            <MenuItem
              icon={<KeyRound />}
              onSelect={() => {
                close();
                setPwOpen(true);
              }}
            >
              {t("修改密码")}
            </MenuItem>
            {info?.webdavEnabled && (
              <MenuItem
                icon={<HardDrive />}
                onSelect={() => {
                  close();
                  copyWebdav();
                }}
              >
                {t("复制 WebDAV 地址")}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem
              icon={<LogOut />}
              destructive
              onSelect={() => {
                close();
                signOut();
              }}
            >
              {t("退出登录")}
            </MenuItem>
          </>
        )}
      </Menu>
      <ChangePasswordDialog open={pwOpen} onOpenChange={setPwOpen} />
    </div>
  );
}

function SidebarContent({ onNavigate }) {
  const { info, user, isAdmin } = useAuth();
  const main = [{ to: "/files", label: t("文件"), icon: <FolderOpen /> }];
  const admin = [
    { to: "/admin/mounts", label: t("存储挂载"), icon: <HardDrive /> },
    { to: "/admin/users", label: t("用户管理"), icon: <Users /> },
    { to: "/admin/settings", label: t("站点设置"), icon: <Settings /> },
  ];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-14 shrink-0 items-center px-3">
        <Link to="/files" onClick={onNavigate} className="flex items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-orange-500 text-white">
            <Cloud className="size-4" />
          </div>
          <span className="truncate font-semibold">{info?.siteTitle || "eo-pan"}</span>
        </Link>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-2">
        <NavGroup label={t("网盘")} items={main} onNavigate={onNavigate} />
        {isAdmin && <NavGroup label={t("管理")} items={admin} onNavigate={onNavigate} />}
        {user?.role === "guest" && (
          <div className="mx-3 mt-3 rounded-md border border-dashed px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {t("只读访客")}
          </div>
        )}
      </div>
      <UserMenu />
    </div>
  );
}

/** Authenticated shell: sidebar navigation + header. */
export function AppLayout() {
  const { info, user, loading } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  if (loading) return <FullPageSpinner />;
  if (info && !info.initialized) return <Navigate to="/setup" replace />;
  if (!user) return <Navigate to="/login" replace />;

  return (
    <div className="flex min-h-svh bg-background">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex">
        <SidebarContent />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="eo-fade-in absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="eo-slide-up absolute inset-y-0 left-0 w-64 border-r border-sidebar-border bg-sidebar text-sidebar-foreground shadow-xl">
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-h-svh min-w-0 flex-1 flex-col md:pl-60">
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur">
          <Button
            variant="ghost"
            size="icon-sm"
            className="md:hidden"
            aria-label={t("打开菜单")}
            onClick={() => setMobileOpen(true)}
          >
            <PanelLeft />
          </Button>
          <span className="truncate text-sm font-medium text-muted-foreground">{info?.siteTitle || "eo-pan"}</span>
          <div className="ml-auto flex items-center gap-1">
            {user.role === "guest" && (
              <Link to="/login" className={buttonClass({ variant: "outline", size: "sm" })}>
                {t("登录")}
              </Link>
            )}
            <LanguageToggle />
            <ThemeToggle />
          </div>
        </header>
        <main className="flex min-h-0 flex-1 flex-col p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
