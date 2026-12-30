import { ArrowLeft, Check, ChevronDown, Loader2, Save, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { DriverIcon } from "@/components/DriverIcon";
import { buttonClass, Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { PageHeader, Spinner, Switch } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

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
  const [query, setQuery] = useState("");
  const comboRef = useRef(null);

  const [path, setPath] = useState("");
  const [driver, setDriver] = useState("");
  const [config, setConfig] = useState({});
  const [downloadMode, setDownloadMode] = useState("");
  const [remark, setRemark] = useState("");
  const [disabled, setDisabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState("");

  const manifest = useMemo(() => drivers.find((d) => d.name === driver) || null, [drivers, driver]);

  // cf-pan style: Chinese pinyin order, e.g. 115分享 → 115开放平台 → 115网盘 → 123云盘 …
  const sortedDrivers = useMemo(
    () => drivers.slice().sort((a, b) => collator.compare(a.displayName, b.displayName)),
    [drivers],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sortedDrivers;
    // Like cf-pan: search by display name / driver id / OpenList driver name only
    return sortedDrivers.filter((d) =>
      [d.displayName, d.name, d.badge].filter(Boolean).join(" ").toLowerCase().includes(q),
    );
  }, [sortedDrivers, query]);

  useEffect(() => {
    if (!pickerOpen) return undefined;
    const onDown = (e) => {
      if (comboRef.current && !comboRef.current.contains(e.target)) setPickerOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setPickerOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [pickerOpen]);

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
    setQuery("");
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

      <form onSubmit={submit} className="grid gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("基本信息")}</CardTitle>
            <CardDescription>{t("选择存储类型并填写挂载位置")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {/* cf-pan style searchable driver combobox */}
            <div ref={comboRef} className="relative grid gap-1.5">
              <label htmlFor="driver-trigger" className="text-sm font-medium">
                {t("存储驱动")} <span className="text-destructive">*</span>
              </label>
              <button
                id="driver-trigger"
                type="button"
                aria-haspopup="listbox"
                aria-expanded={pickerOpen}
                onClick={() => {
                  setPickerOpen((o) => !o);
                  setQuery("");
                }}
                className={cn(
                  "flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 text-sm shadow-xs outline-none transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40",
                  !driver && "text-muted-foreground",
                )}
              >
                <span className="truncate">
                  {driver && manifest
                    ? manifest.displayName
                    : t("选择存储类型（共 {count} 种）", { count: drivers.length })}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {driver && manifest?.badge && (
                    <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] leading-4 text-muted-foreground">
                      {manifest.badge}
                    </span>
                  )}
                  <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", pickerOpen && "rotate-180")} />
                </span>
              </button>

              {pickerOpen && (
                <div className="absolute left-0 right-0 top-full z-50 mt-1.5 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg">
                  <div className="flex items-center gap-2 border-b px-3">
                    <Search className="size-4 shrink-0 text-muted-foreground" />
                    <input
                      id="driver-search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t("搜索：名称 / OpenList 驱动名…")}
                      autoComplete="off"
                      autoFocus
                      className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                    />
                  </div>
                  <div role="listbox" className="max-h-80 overflow-y-auto p-1.5">
                    <div className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">{t("内置驱动")}</div>
                    {filtered.length === 0 ? (
                      <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                        {t("未找到匹配的存储类型")}
                      </div>
                    ) : (
                      filtered.map((d) => (
                        <button
                          key={d.name}
                          type="button"
                          role="option"
                          aria-selected={driver === d.name}
                          data-driver={d.name}
                          onClick={() => pickDriver(d.name)}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted",
                            driver === d.name && "bg-muted font-medium",
                          )}
                        >
                          <span className="truncate">{d.displayName}</span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {d.badge && (
                              <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] leading-4 text-muted-foreground">
                                {d.badge}
                              </span>
                            )}
                            {driver === d.name && <Check className="size-3.5 text-primary" />}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}

              {driver && manifest && (
                <div className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                  <DriverIcon name={driver} size="sm" />
                  <span className="pt-1">{manifest.description}</span>
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("挂载路径")} htmlFor="mount-path" required help={t("挂载路径（如 / 或 /backup）")}>
                <Input
                  id="mount-path"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  placeholder="/backup"
                  className="font-mono"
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
                <span className="text-xs text-muted-foreground">{disabled ? t("禁用") : t("已启用")}</span>
              </div>
              <Switch checked={!disabled} onCheckedChange={(v) => setDisabled(!v)} />
            </div>
          </CardContent>
        </Card>

        {driver && manifest && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("驱动配置")}</CardTitle>
              <CardDescription>
                {manifest.displayName}
                {manifest.badge ? ` · ${manifest.badge}` : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {(manifest.config || []).map((f) => {
                const value = config[f.key] ?? f.default ?? "";
                if (f.type === "boolean") {
                  return (
                    <div key={f.key} className="flex items-start justify-between gap-4 rounded-lg border p-3">
                      <div className="grid gap-0.5">
                        <span className="text-sm font-medium">{f.label}</span>
                        {f.help && <span className="text-xs text-muted-foreground">{f.help}</span>}
                      </div>
                      <Switch checked={!!config[f.key]} onCheckedChange={(v) => setField(f.key, v)} />
                    </div>
                  );
                }
                if (f.type === "text") {
                  return (
                    <Field key={f.key} label={f.label} htmlFor={`cfg-${f.key}`} required={f.required} help={f.help}>
                      <Textarea
                        id={`cfg-${f.key}`}
                        rows={f.secret ? 3 : 4}
                        value={value}
                        placeholder={f.placeholder || (f.secret && isEdit ? "******" : "")}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(e) => setField(f.key, e.target.value)}
                        className={cn("font-mono text-xs", f.secret && "break-all")}
                      />
                    </Field>
                  );
                }
                const inputType = f.type === "password" ? "password" : f.type === "number" ? "number" : f.type === "url" ? "url" : "text";
                return (
                  <Field key={f.key} label={f.label} htmlFor={`cfg-${f.key}`} required={f.required} help={f.help}>
                    {f.type === "select" ? (
                      <Select id={`cfg-${f.key}`} value={String(value)} onChange={(e) => setField(f.key, e.target.value)}>
                        {(f.options || []).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Input
                        id={`cfg-${f.key}`}
                        type={inputType}
                        value={value}
                        placeholder={f.placeholder || (f.secret && isEdit ? "******" : "")}
                        autoComplete={f.type === "password" ? "new-password" : "off"}
                        onChange={(e) => setField(f.key, e.target.value)}
                        className={
                          f.type === "url" || f.secret || f.key === "endpoint" || f.key === "url" || f.key === "path" || f.key === "rootPath"
                            ? "font-mono text-xs"
                            : undefined
                        }
                      />
                    )}
                  </Field>
                );
              })}
            </CardContent>
          </Card>
        )}

        {formError && <p className="text-sm text-destructive">{formError}</p>}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Link to="/admin/mounts" className={buttonClass({ variant: "outline" })}>
            {t("取消")}
          </Link>
          <Button type="submit" disabled={pending || !driver}>
            {pending ? <Loader2 className="animate-spin" /> : <Save />}
            {pending ? t("保存中") : t("保存挂载")}
          </Button>
        </div>
      </form>
    </div>
  );
}
