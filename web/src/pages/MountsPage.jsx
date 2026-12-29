import { CheckCircle2, CircleAlert, Loader2, Pencil, Plus, Trash2, Wifi } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { DriverIcon } from "@/components/DriverIcon";
import { buttonClass, Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/files/dialogs";
import { Badge, PageHeader, Spinner } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";

const DOWNLOAD_LABEL = {
  redirect: "302 重定向到源站",
  proxy: "由函数代理中转",
};

export function MountsPage() {
  const [mounts, setMounts] = useState(null);
  const [drivers, setDrivers] = useState([]);
  const [error, setError] = useState("");
  const [tests, setTests] = useState({});
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [m, d] = await Promise.all([api.admin.mounts(), api.admin.drivers()]);
      setMounts(m);
      setDrivers(d);
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const driverOf = (name) => drivers.find((d) => d.name === name);

  const test = async (m) => {
    setTests((prev) => ({ ...prev, [m.id]: { status: "testing" } }));
    try {
      const res = await api.admin.testMount(m.id);
      setTests((prev) => ({ ...prev, [m.id]: { status: res.ok ? "ok" : "error", message: res.ok ? res.info : res.error } }));
      if (res.ok) toast.success(t("连接成功"));
      else toast.error(`${t("连接失败")}: ${res.error}`);
    } catch (e) {
      setTests((prev) => ({ ...prev, [m.id]: { status: "error", message: errorMessage(e) } }));
      toast.error(errorMessage(e));
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.admin.deleteMount(deleteTarget.id);
      toast.success(t("挂载已删除"));
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <PageHeader title={t("存储挂载")} description={t("提示：挂载点可以嵌套，例如在 / 下再挂载 /backup、/team。同一目录树的多个挂载会合并显示。")}>
        <Link to="/admin/mounts/new" className={buttonClass({ size: "sm" })}>
          <Plus /> {t("添加挂载")}
        </Link>
      </PageHeader>

      {error && <p className="mb-4 text-sm text-destructive">{error}</p>}

      {!mounts && !error && (
        <div className="flex justify-center py-16">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      )}

      {mounts && mounts.length === 0 && (
        <div className="rounded-xl border border-dashed py-16 text-center text-sm text-muted-foreground">
          {t("还没有配置任何存储挂载，点击右上角「添加挂载」开始。")}
        </div>
      )}

      <div className="grid gap-3">
        {(mounts || []).map((m) => {
          const testState = tests[m.id];
          const manifest = driverOf(m.driver);
          const caps = manifest?.capabilities || {};
          return (
            <div key={m.id} className="rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-start gap-3">
                <DriverIcon name={m.driver} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold">{m.path}</span>
                    <Badge variant="secondary">{manifest?.displayName || m.driver}</Badge>
                    {m.disabled ? <Badge variant="muted">{t("禁用")}</Badge> : <Badge variant="success">{t("已启用")}</Badge>}
                    {m.downloadMode && <Badge variant="outline">{t(DOWNLOAD_LABEL[m.downloadMode] || m.downloadMode)}</Badge>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {m.remark && <span>{m.remark}</span>}
                    <span>
                      {["upload", "mkdir", "range", "directUpload"]
                        .filter((k) => caps[k])
                        .map((k) => ({ upload: "读写", mkdir: "建目录", range: "Range", directUpload: "浏览器直传" })[k])
                        .join(" · ")}
                    </span>
                  </div>
                  {testState && (
                    <div
                      className={`mt-2 flex items-center gap-1.5 text-xs ${
                        testState.status === "ok"
                          ? "text-emerald-600 dark:text-emerald-400"
                          : testState.status === "error"
                            ? "text-destructive"
                            : "text-muted-foreground"
                      }`}
                    >
                      {testState.status === "testing" && <Loader2 className="size-3.5 animate-spin" />}
                      {testState.status === "ok" && <CheckCircle2 className="size-3.5" />}
                      {testState.status === "error" && <CircleAlert className="size-3.5" />}
                      <span className="break-all">
                        {testState.status === "testing" ? t("测试中") : testState.message}
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="outline" size="sm" onClick={() => test(m)} disabled={testState?.status === "testing"}>
                    {testState?.status === "testing" ? <Loader2 className="animate-spin" /> : <Wifi />}
                    {t("测试连接")}
                  </Button>
                  <Link to={`/admin/mounts/${m.id}`} className={buttonClass({ variant: "ghost", size: "icon-sm" })} aria-label={t("编辑")} title={t("编辑")}>
                    <Pencil />
                  </Link>
                  <Button variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label={t("删除")} title={t("删除")} onClick={() => setDeleteTarget(m)}>
                    <Trash2 />
                  </Button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={!!deleteTarget}
        title={t("删除挂载")}
        description={t("删除后不会删除远端文件，仅移除挂载配置。")}
        pending={deleting}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        onConfirm={remove}
      />
    </div>
  );
}
