import { Check, Copy, Loader2, Save } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { PageHeader, Spinner, Switch } from "@/components/ui/misc";
import { useAuth } from "@/context/AuthContext";
import { api, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";

export function SettingsPage() {
  const { refreshInfo } = useAuth();
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setSettings(await api.admin.settings());
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const set = (patch) => setSettings((prev) => ({ ...prev, ...patch }));

  const save = async (e) => {
    e?.preventDefault?.();
    if (!settings) return;
    setPending(true);
    try {
      const saved = await api.admin.saveSettings({
        siteTitle: settings.siteTitle,
        guestEnabled: !!settings.guestEnabled,
        guestBasePath: settings.guestBasePath || "/",
        linkExpiry: Number(settings.linkExpiry) || 0,
        webdavEnabled: !!settings.webdavEnabled,
        webdavRedirect: !!settings.webdavRedirect,
      });
      setSettings(saved);
      await refreshInfo();
      toast.success(t("站点设置已保存"));
    } catch (e2) {
      toast.error(errorMessage(e2));
    } finally {
      setPending(false);
    }
  };

  const davUrl = `${window.location.origin}/dav/`;
  const copyDav = async () => {
    try {
      await navigator.clipboard.writeText(davUrl);
      setCopied(true);
      toast.success(t("已复制"));
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error(davUrl);
    }
  };

  if (!settings && !error) {
    return (
      <div className="flex justify-center py-20">
        <Spinner className="size-5 text-muted-foreground" />
      </div>
    );
  }

  if (error) return <p className="text-sm text-destructive">{error}</p>;

  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader title={t("站点设置")} description={t("设置会立即生效，无需重新部署。")} />

      <form onSubmit={save} className="grid gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("站点名称")}</CardTitle>
          </CardHeader>
          <CardContent>
            <Field label={t("站点名称")} htmlFor="s-title" required>
              <Input id="s-title" value={settings.siteTitle || ""} onChange={(e) => set({ siteTitle: e.target.value })} maxLength={60} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("访客模式")}</CardTitle>
            <CardDescription>{t("允许未登录用户只读浏览指定目录")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <span className="text-sm font-medium">{t("访客模式")}</span>
              <Switch checked={!!settings.guestEnabled} onCheckedChange={(v) => set({ guestEnabled: v })} />
            </div>
            <Field label={t("访客根目录")} htmlFor="s-guest-path" help={t("访客只能访问该目录及其子目录")}>
              <Input
                id="s-guest-path"
                value={settings.guestBasePath || "/"}
                onChange={(e) => set({ guestBasePath: e.target.value })}
                disabled={!settings.guestEnabled}
                className="font-mono"
                placeholder="/"
              />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">WebDAV</CardTitle>
            <CardDescription>
              {t("开启后可通过 /dav/ 使用 Finder、Windows 资源管理器、rclone、Infuse 等挂载")}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <div className="grid gap-0.5">
                <span className="text-sm font-medium">{t("启用WebDAV")}</span>
                <span className="text-xs text-muted-foreground">{t("用户名和密码与网页登录相同")}</span>
              </div>
              <Switch checked={!!settings.webdavEnabled} onCheckedChange={(v) => set({ webdavEnabled: v })} />
            </div>

            <Field label={t("WebDAV 地址")} htmlFor="s-dav-url">
              <div className="flex gap-2">
                <Input id="s-dav-url" value={davUrl} readOnly className="font-mono text-xs" />
                <Button variant="outline" onClick={copyDav} type="button">
                  {copied ? <Check /> : <Copy />}
                  {copied ? t("已复制") : t("复制")}
                </Button>
              </div>
            </Field>

            <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
              <div className="grid gap-0.5">
                <span className="text-sm font-medium">{t("WebDAV 下载走 302 重定向")}</span>
                <span className="text-xs text-muted-foreground">
                  {t("关闭时所有下载都经函数代理，更安全但消耗函数流量")}
                </span>
              </div>
              <Switch
                checked={!!settings.webdavRedirect}
                onCheckedChange={(v) => set({ webdavRedirect: v })}
                disabled={!settings.webdavEnabled}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("下载链接")}</CardTitle>
          </CardHeader>
          <CardContent>
            <Field label={t("链接有效期")} htmlFor="s-expiry" help={t("签名链接有效期（秒，0 表示永久）")}>
              <Input
                id="s-expiry"
                type="number"
                min={0}
                value={settings.linkExpiry ?? 3600}
                onChange={(e) => set({ linkExpiry: e.target.value === "" ? 0 : Number(e.target.value) })}
                className="max-w-48"
              />
            </Field>
          </CardContent>
        </Card>

        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Save />}
            {pending ? t("保存中") : t("保存")}
          </Button>
        </div>
      </form>
    </div>
  );
}
