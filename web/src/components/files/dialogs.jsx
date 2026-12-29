import { ChevronLeft, Folder, Home, Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";
import { baseName, joinPath, parentPath } from "@/lib/utils";

export function NameDialog({ open, title, initial = "", placeholder, pending, onOpenChange, onSubmit }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setName(initial);
      setError("");
    }
  }, [open, initial]);

  const submit = (e) => {
    e.preventDefault();
    const value = name.trim();
    if (!value) return setError(t("名称不能为空"));
    if (value.includes("/") || value.includes("\\")) return setError(t("名称不能包含斜杠"));
    onSubmit(value);
  };

  return (
    <Dialog open={open} onClose={() => !pending && onOpenChange(false)} title={title} size="sm">
      <form onSubmit={submit} className="grid gap-4">
        <Field label={t("名称")} htmlFor="name-dialog-input">
          <Input
            id="name-dialog-input"
            autoFocus
            value={name}
            placeholder={placeholder}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            {t("取消")}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? t("保存中") : t("确定")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ConfirmDialog({ open, title, description, confirmLabel, pending, onOpenChange, onConfirm }) {
  return (
    <Dialog
      open={open}
      onClose={() => !pending && onOpenChange(false)}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            {t("取消")}
          </Button>
          <Button variant="destructive" onClick={onConfirm} disabled={pending}>
            {pending ? t("删除中") : confirmLabel || t("删除")}
          </Button>
        </>
      }
    />
  );
}

export function DestinationDialog({ open, title, confirmLabel, startPath = "/", pending, onOpenChange, onConfirm }) {
  const [path, setPath] = useState(startPath);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (p) => {
    setLoading(true);
    setError("");
    try {
      const res = await api.fs.list(p);
      setData(res);
    } catch (e) {
      setError(errorMessage(e));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      const p = startPath || "/";
      setPath(p);
      load(p);
    }
  }, [open, startPath, load]);

  const goto = (p) => {
    setPath(p);
    load(p);
  };

  const folders = (data?.items || []).filter((i) => i.isDir);
  const crumbs = [];
  let acc = "";
  for (const seg of path.split("/").filter(Boolean)) {
    acc += "/" + seg;
    crumbs.push({ name: seg, path: acc });
  }

  return (
    <Dialog
      open={open}
      onClose={() => !pending && onOpenChange(false)}
      title={title}
      description={t("选择目标文件夹")}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            {t("取消")}
          </Button>
          <Button onClick={() => onConfirm(path)} disabled={pending || loading}>
            {pending ? t("保存中") : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="overflow-hidden rounded-lg border">
        <div className="flex items-center gap-1 border-b bg-muted/40 px-2 py-1.5 text-sm">
          <button
            type="button"
            onClick={() => path !== "/" && goto(parentPath(path))}
            disabled={path === "/"}
            className="flex size-7 cursor-pointer items-center justify-center rounded hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
            aria-label={t("返回上一级")}
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => goto("/")}
            className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 hover:bg-accent"
          >
            <Home className="size-3.5" />
            <span className="max-w-44 truncate font-medium">{path === "/" ? "/" : baseName(path)}</span>
          </button>
          {path !== "/" && (
            <span className="ml-auto truncate pl-2 text-xs text-muted-foreground" title={path}>
              {path}
            </span>
          )}
        </div>
        <div className="h-64 overflow-y-auto p-1">
          {loading ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : error ? (
            <div className="flex h-full items-center justify-center px-4 text-center text-sm text-destructive">{error}</div>
          ) : folders.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              {t("没有可选的子文件夹")}
            </div>
          ) : (
            folders.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => goto(f.path)}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-accent"
              >
                <Folder className="size-4 shrink-0 fill-amber-400/80 text-amber-500" />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                {f.mountPoint && <span className="text-[10px] text-muted-foreground">{t("挂载点")}</span>}
              </button>
            ))
          )}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {t("当前文件夹")}: <span className="font-mono">{path}</span>
      </p>
    </Dialog>
  );
}

export function joinDestination(base, name) {
  return joinPath(base, name);
}
