import { ArrowLeft, Check, Loader2, Save } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { DriverIcon } from "@/components/DriverIcon";
import { buttonClass, Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { PageHeader, Spinner, Switch } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

function defaultsFor(manifest) {
  const cfg = {};
  for (const f of manifest?.config || []) {
    if (f.default !== undefined) cfg[f.key] = f.default;
  }
  return cfg;
}

export function MountFormPage() {
  const { id } = useParams();
  const isEdit = !!id;
  const navigate = useNavigate();

  const [drivers, setDrivers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);

  const [path, setPath] = useState("");
  const [driver, setDriver] = useState("");
  const [config, setConfig] = useState({});
  const [downloadMode, setDownloadMode] = useState("");
  const [remark, setRemark] = useState("");
  const [disabled, setDisabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState("");

  const manifest = useMemo(() => drivers.find((d) => d.name === driver) || null, [drivers, driver]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ds, ms] = await Promise.all([api.admin.drivers(), isEdit ? api.admin.mounts() : Promise.resolve([])]);
      setDrivers(ds);
      if (isEdit) {
        const m = ms.find((x) => x.id === id);
        if (!m) {
          setLoadError("挂载不存在");
        } else {
          setPath(m.path);
          setDriver(m.driver);
          setConfig({ ...defaultsFor(ds.find((d) => d.name === m.driver)), ...(m.config || {}) });
          setDownloadMode(m.downloadMode || "");
          setRemark(m.remark || "");
          setDisabled(!!m.disabled);
        }
      } else {
        setPickerOpen(true);
      }
      setLoadError("");
    } catch (e) {
      setLoadError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id, isEdit]);

  useEffect(() => {
    load();
  }, [load]);

  const pickDriver = (name) => {
    const m = drivers.find((d) => d.name === name);
    setDriver(name);
    setConfig(defaultsFor(m));
    setPickerOpen(false);
    setFormError("");
  };

  const setField = (key, value) => setConfig((prev) => ({ ...prev, [key]: value }));

  const submit = async (e) => {
    e.preventDefault();
    setFormError("");
    if (!driver) return setFormError(t("请选择存储驱动"));
    if (!path.trim()) return setFormError(t("挂载路径不能为空"));
    for (const f of manifest?.config || []) {
      const v = config[f.key];
      if (f.required && (v === undefined || v === null || v === "")) {
        return setFormError(t("请填写「{label}」", { label: f.label }));
      }
    }
    setPending(true);
    try {
      const payload = {
        path: path.trim(),
        driver,
        config,
        downloadMode: downloadMode || null,
        remark: remark.trim(),
        disabled,
      };
      if (isEdit) await api.admin.updateMount(id, payload);
      else await api.admin.createMount(payload);
      toast.success(t("挂载已保存"));
      navigate("/admin/mounts");
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner className="size-5 text-muted-foreground" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="grid gap-4">
        <p className="text-sm text-destructive">{loadError}</p>
        <div>
          <Link to="/admin/mounts" className={buttonClass({ variant: "outline", size: "sm" })}>
            <ArrowLeft /> {t("返回")}
          </Link>
        </div>
      </div>
    );
  }

  const showPicker = pickerOpen || !driver;

  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader
        title={isEdit ? t("编辑存储挂载") : t("添加存储挂载")}
        description={isEdit ? `${manifest?.displayName || driver} · ${path}` : undefined}
      >
        <Link to="/admin/mounts" className={buttonClass({ variant: "outline", size: "sm" })}>
          <ArrowLeft /> {t("返回")}
        </Link>
      </PageHeader>

      {showPicker ? (
        <div>
          <h2 className="mb-3 text-sm font-medium">{t("选择存储驱动")}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {drivers.map((d) => (
              <button
                key={d.name}
                type="button"
                onClick={() => pickDriver(d.name)}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-4 text-left transition-all hover:border-ring/70 hover:shadow-md",
                  driver === d.name && "border-primary ring-2 ring-primary/30",
                )}
              >
                <DriverIcon name={d.name} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{d.displayName}</span>
                    {driver === d.name && <Check className="size-4 text-primary" />}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{d.description}</p>
                </div>
              </button>
            ))}
          </div>
          {isEdit && (
            <div className="mt-4">
              <Button variant="outline" onClick={() => setPickerOpen(false)}>
                {t("取消")}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("基本信息")}</CardTitle>
              <CardDescription>{manifest?.description}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              <div className="flex items-center gap-3 rounded-lg border bg-muted/30 p-3">
                <DriverIcon name={driver} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{manifest?.displayName || driver}</div>
                  <div className="text-xs text-muted-foreground">{manifest?.description}</div>
                </div>
                <Button variant="outline" size="sm" onClick={() => setPickerOpen(true)}>
                  {t("更换驱动")}
                </Button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("挂载路径")} htmlFor="mount-path" required help={t("挂载路径（如 / 或 /backup）")}>
                  <Input
                    id="mount-path"
                    value={path}
                    onChange={(e) => setPath(e.target.value)}
                    placeholder="/backup"
                    className="font-mono"
                    autoFocus
                  />
                </Field>
                <Field label={t("下载方式")} htmlFor="mount-download">
                  <Select id="mount-download" value={downloadMode} onChange={(e) => setDownloadMode(e.target.value)}>
                    <option value="">{t("跟随驱动默认")}</option>
                    <option value="proxy">{t("由函数代理中转")}</option>
                    <option value="redirect">{t("302 重定向到源站")}</option>
                  </Select>
                </Field>
              </div>

              <Field label={t("备注")} htmlFor="mount-remark">
                <Input
                  id="mount-remark"
                  value={remark}
                  onChange={(e) => setRemark(e.target.value)}
                  placeholder={t("备注可选")}
                  maxLength={100}
                />
              </Field>

              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div className="grid gap-0.5">
                  <span className="text-sm font-medium">{t("启用此挂载")}</span>
                  <span className="text-xs text-muted-foreground">
                    {disabled ? t("禁用") : t("已启用")}
                  </span>
                </div>
                <Switch checked={!disabled} onCheckedChange={(v) => setDisabled(!v)} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("驱动配置")}</CardTitle>
              <CardDescription>{manifest?.displayName}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {(manifest?.config || []).map((f) => {
                const value = config[f.key];
                if (f.type === "boolean") {
                  return (
                    <div key={f.key} className="flex items-start justify-between gap-4 rounded-lg border p-3">
                      <div className="grid gap-0.5">
                        <span className="text-sm font-medium">{f.label}</span>
                        {f.help && <span className="text-xs text-muted-foreground">{f.help}</span>}
                      </div>
                      <Switch checked={!!value} onCheckedChange={(v) => setField(f.key, v)} />
                    </div>
                  );
                }
                return (
                  <Field key={f.key} label={f.label} htmlFor={`cfg-${f.key}`} required={f.required} help={f.help}>
                    {f.type === "select" ? (
                      <Select id={`cfg-${f.key}`} value={value ?? ""} onChange={(e) => setField(f.key, e.target.value)}>
                        {(f.options || []).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Input
                        id={`cfg-${f.key}`}
                        type={f.type === "password" ? "password" : f.type === "number" ? "number" : "text"}
                        value={value ?? ""}
                        placeholder={f.placeholder || (f.secret && isEdit ? "******" : "")}
                        autoComplete={f.type === "password" ? "new-password" : "off"}
                        onChange={(e) => setField(f.key, f.type === "number" ? e.target.value : e.target.value)}
                        className={f.key === "endpoint" || f.key === "url" || f.key === "path" ? "font-mono text-xs" : undefined}
                      />
                    )}
                  </Field>
                );
              })}
            </CardContent>
          </Card>

          {formError && <p className="text-sm text-destructive">{formError}</p>}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Link to="/admin/mounts" className={buttonClass({ variant: "outline" })}>
              {t("取消")}
            </Link>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <Save />}
              {pending ? t("保存中") : t("保存挂载")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
