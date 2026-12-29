import {
  Copy,
  Download,
  ExternalLink,
  FolderInput,
  FolderPlus,
  LayoutGrid,
  Link2,
  List,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmDialog, DestinationDialog, NameDialog } from "@/components/files/dialogs";
import { FileView, sortItems } from "@/components/files/FileView";
import { PathBreadcrumb } from "@/components/files/PathBreadcrumb";
import { PreviewDialog } from "@/components/files/PreviewDialog";
import { UploadPanel } from "@/components/files/UploadPanel";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
import { useAuth } from "@/context/AuthContext";
import { api, errorMessage, getToken } from "@/lib/api";
import { t } from "@/lib/i18n";
import {
  PREVIEWABLE,
  absoluteUrl,
  baseName,
  cn,
  encodePath,
  fileKind,
  joinPath,
  parentPath,
  withQuery,
} from "@/lib/utils";

const VIEW_KEY = "eo-pan-view";

function xhrPut(url, file, { headers = {}, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) {
      try {
        xhr.setRequestHeader(k, v);
      } catch {
        /* ignore forbidden headers */
      }
    }
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve(xhr);
      let msg = `${t("上传失败")} (${xhr.status})`;
      try {
        const j = JSON.parse(xhr.responseText);
        msg = j?.error?.message || msg;
      } catch {
        /* ignore */
      }
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error(t("网络错误，上传失败")));
    xhr.onabort = () => reject(new Error(t("上传已取消")));
    xhr.send(file);
  });
}

export function FilesPage() {
  const params = useParams();
  const splat = params["*"] || "";
  const path =
    "/" +
    splat
      .split("/")
      .filter(Boolean)
      .map((s) => {
        try {
          return decodeURIComponent(s);
        } catch {
          return s;
        }
      })
      .join("/");
  const navigate = useNavigate();
  const { user, isAdmin } = useAuth();

  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });
  const [sort, setSort] = useState({ key: "name", desc: false });
  const [selected, setSelected] = useState(new Set());
  const [dialog, setDialog] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState(null);
  const [uploads, setUploads] = useState([]);
  const fileInput = useRef(null);
  const dragDepth = useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      /* ignore */
    }
  }, [view]);

  const load = useCallback(async (p, { silent = false } = {}) => {
    if (!silent) setLoading(true);
    setFetching(true);
    try {
      const res = await api.fs.list(p);
      setData(res);
      setError(null);
      return res;
    } catch (e) {
      setError(e);
      if (silent) toast.error(errorMessage(e));
      return null;
    } finally {
      setLoading(false);
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    setData(null);
    setSelected(new Set());
    load(path);
  }, [path, load]);

  const items = useMemo(() => (data ? sortItems(data.items, sort) : null), [data, sort]);
  const caps = data?.capabilities || {};
  const perms = {
    write: isAdmin || !!user?.perms?.write,
    delete: isAdmin || !!user?.perms?.delete,
  };
  const can = {
    upload: perms.write && !!caps.upload,
    mkdir: perms.write && !!caps.mkdir,
    rename: perms.write && !!caps.rename,
    move: perms.write && perms.delete && !!caps.move,
    copy: perms.write && !!caps.copy,
    remove: perms.delete && !!caps.remove,
  };

  const goto = useCallback(
    (p) => {
      const target = p === "/" ? "/files" : `/files${encodePath(p)}`;
      navigate(target);
    },
    [navigate],
  );

  const closeDialog = () => setDialog(null);

  const runOp = async (fn, successMessage) => {
    setPending(true);
    try {
      await fn();
      if (successMessage) toast.success(successMessage);
      closeDialog();
      setSelected(new Set());
      await load(path, { silent: true });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  const openItem = (item) => {
    if (item.isDir) return goto(item.path);
    if (PREVIEWABLE.has(fileKind(item.name, item.mime)) && item.url) {
      setDialog({ type: "preview", item });
      return;
    }
    if (item.url) window.location.href = withQuery(item.url, "dl", "1");
  };

  /* -------------------------------- uploads -------------------------------- */

  const updateUpload = (id, patch) => {
    setUploads((prev) => prev.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  };

  const uploadOne = async (file, dirPath) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const targetPath = joinPath(dirPath, file.name);
    const mime = file.type || "application/octet-stream";
    setUploads((prev) => [...prev, { id, name: file.name, size: file.size, progress: 0, status: "uploading" }]);
    try {
      const info = await api.fs.uploadUrl(targetPath, file.size, mime);
      if (info?.direct && info.url) {
        await xhrPut(info.url, file, {
          headers: info.headers || { "Content-Type": mime },
          onProgress: (p) => updateUpload(id, { progress: p }),
        });
        await api.fs.finishUpload(targetPath, file.size, mime);
      } else {
        await xhrPut("/api/fs/put", file, {
          headers: {
            "X-Path": encodeURIComponent(targetPath),
            "Content-Type": mime,
            Authorization: `Bearer ${getToken()}`,
          },
          onProgress: (p) => updateUpload(id, { progress: p }),
        });
      }
      updateUpload(id, { status: "done", progress: 1 });
      load(path, { silent: true });
    } catch (e) {
      updateUpload(id, { status: "error", error: errorMessage(e) });
    }
  };

  const uploadFiles = (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    for (const f of files) uploadOne(f, path);
  };

  /* ------------------------------- drag & drop ------------------------------ */

  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");

  const onDragEnter = (e) => {
    if (!can.upload || !hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };
  const onDragLeave = (e) => {
    if (!can.upload || !hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDragOver = (e) => {
    if (!can.upload || !hasFiles(e)) return;
    e.preventDefault();
  };
  const onDrop = (e) => {
    if (!can.upload || !hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    uploadFiles(e.dataTransfer.files);
  };

  /* --------------------------------- menu ---------------------------------- */

  const menuFor = (item) => {
    const fixed = !!item.mountPoint;
    return (
      <>
        <MenuItem icon={<ExternalLink />} onSelect={() => openItem(item)}>
          {t("打开")}
        </MenuItem>
        {!item.isDir && item.url && (
          <>
            <MenuItem
              icon={<Download />}
              onSelect={() => {
                window.location.href = withQuery(item.url, "dl", "1");
              }}
            >
              {t("下载")}
            </MenuItem>
            <MenuItem
              icon={<Link2 />}
              onSelect={() =>
                navigator.clipboard
                  .writeText(absoluteUrl(item.url))
                  .then(() => toast.success(t("链接已复制")))
                  .catch(() => toast.error(t("链接已复制")))
              }
            >
              {t("复制直链")}
            </MenuItem>
          </>
        )}
        {!fixed && (can.rename || can.move || can.copy) && <MenuSeparator />}
        {!fixed && can.rename && (
          <MenuItem icon={<Pencil />} onSelect={() => setDialog({ type: "rename", item })}>
            {t("重命名")}
          </MenuItem>
        )}
        {!fixed && can.move && (
          <MenuItem icon={<FolderInput />} onSelect={() => setDialog({ type: "move", paths: [item.path] })}>
            {t("移动到…")}
          </MenuItem>
        )}
        {!fixed && can.copy && (
          <MenuItem icon={<Copy />} onSelect={() => setDialog({ type: "copy", paths: [item.path] })}>
            {t("复制到…")}
          </MenuItem>
        )}
        {!fixed && can.remove && (
          <>
            <MenuSeparator />
            <MenuItem icon={<Trash2 />} destructive onSelect={() => setDialog({ type: "delete", paths: [item.path] })}>
              {t("删除")}
            </MenuItem>
          </>
        )}
      </>
    );
  };

  const selection = can.move || can.copy || can.remove
    ? {
        selected,
        onToggle: (p, checked) =>
          setSelected((prev) => {
            const next = new Set(prev);
            if (checked) next.add(p);
            else next.delete(p);
            return next;
          }),
        onToggleAll: (checked) =>
          setSelected(checked ? new Set((items || []).map((i) => i.path)) : new Set()),
      }
    : undefined;

  const selectedPaths = [...selected];
  const selectionHasMount = (items || []).some((i) => i.mountPoint && selected.has(i.path));

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <PathBreadcrumb path={path} onNavigate={goto} />
        {data?.mount?.driverName && (
          <Badge variant="muted" className="hidden sm:inline-flex">
            {data.mount.driverName}
          </Badge>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {can.upload && (
            <>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  uploadFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <Button size="sm" onClick={() => fileInput.current?.click()}>
                <Upload /> {t("上传")}
              </Button>
            </>
          )}
          {can.mkdir && (
            <Button size="sm" variant="outline" onClick={() => setDialog({ type: "mkdir" })}>
              <FolderPlus /> {t("新建文件夹")}
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={t("刷新")}
            title={t("刷新")}
            disabled={fetching}
            onClick={() => load(path, { silent: true })}
          >
            <RefreshCw className={cn(fetching && "animate-spin")} />
          </Button>
          <div className="inline-flex overflow-hidden rounded-md border">
            <button
              type="button"
              aria-label={t("列表视图")}
              title={t("列表视图")}
              onClick={() => setView("list")}
              className={cn(
                "flex size-8 cursor-pointer items-center justify-center transition-colors",
                view === "list" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/60",
              )}
            >
              <List className="size-4" />
            </button>
            <button
              type="button"
              aria-label={t("网格视图")}
              title={t("网格视图")}
              onClick={() => setView("grid")}
              className={cn(
                "flex size-8 cursor-pointer items-center justify-center border-l transition-colors",
                view === "grid" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/60",
              )}
            >
              <LayoutGrid className="size-4" />
            </button>
          </div>
        </div>
      </div>

      {selected.size > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/50 px-3 py-1.5 text-sm">
          <span>{t("已选择 {count} 项", { count: selected.size })}</span>
          <div className="ml-auto flex flex-wrap items-center gap-1">
            {can.move && !selectionHasMount && (
              <Button size="sm" variant="ghost" onClick={() => setDialog({ type: "move", paths: selectedPaths })}>
                <FolderInput /> {t("移动")}
              </Button>
            )}
            {can.copy && !selectionHasMount && (
              <Button size="sm" variant="ghost" onClick={() => setDialog({ type: "copy", paths: selectedPaths })}>
                <Copy /> {t("复制")}
              </Button>
            )}
            {can.remove && !selectionHasMount && (
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => setDialog({ type: "delete", paths: selectedPaths })}
              >
                <Trash2 /> {t("删除")}
              </Button>
            )}
            <Button size="icon-sm" variant="ghost" aria-label={t("取消选择")} onClick={() => setSelected(new Set())}>
              <X />
            </Button>
          </div>
        </div>
      )}

      {error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-20 text-center">
          <p className="max-w-md text-sm text-destructive">{errorMessage(error)}</p>
          {path !== "/" && (
            <Button variant="outline" size="sm" onClick={() => goto(parentPath(path))}>
              {t("返回上一级")}
            </Button>
          )}
        </div>
      ) : (
        <FileView
          items={items}
          loading={loading}
          view={view}
          sort={sort}
          onSortChange={setSort}
          onOpen={openItem}
          menuFor={menuFor}
          selection={selection}
          emptyText={can.upload ? t("此文件夹为空，拖拽文件到这里上传") : t("此文件夹为空")}
        />
      )}

      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/80">
          <div className="flex flex-col items-center gap-2 text-primary">
            <Upload className="size-8" />
            <span className="text-sm font-medium">{t("松开以上传到当前文件夹")}</span>
          </div>
        </div>
      )}

      <UploadPanel
        uploads={uploads}
        onDismiss={() => setUploads((prev) => prev.filter((u) => u.status === "uploading"))}
        onClearFinished={() => setUploads((prev) => prev.filter((u) => u.status === "uploading"))}
      />

      <NameDialog
        open={dialog?.type === "mkdir"}
        title={t("新建文件夹")}
        placeholder={t("文件夹名称")}
        pending={pending}
        onOpenChange={(o) => !o && closeDialog()}
        onSubmit={(name) => runOp(() => api.fs.mkdir(joinPath(path, name)))}
      />
      <NameDialog
        open={dialog?.type === "rename"}
        title={t("重命名")}
        placeholder={t("新名称")}
        initial={dialog?.type === "rename" ? dialog.item.name : ""}
        pending={pending}
        onOpenChange={(o) => !o && closeDialog()}
        onSubmit={(name) =>
          dialog?.type === "rename" && runOp(() => api.fs.rename(dialog.item.path, name))
        }
      />
      <DestinationDialog
        open={dialog?.type === "move" || dialog?.type === "copy"}
        title={dialog?.type === "copy" ? t("复制到") : t("移动到")}
        confirmLabel={dialog?.type === "copy" ? t("复制到此处") : t("移动到此处")}
        startPath={path}
        pending={pending}
        onOpenChange={(o) => !o && closeDialog()}
        onConfirm={(dst) => {
          if (dialog?.type === "move") runOp(() => api.fs.move(dialog.paths, dst));
          else if (dialog?.type === "copy") runOp(() => api.fs.copy(dialog.paths, dst));
        }}
      />
      <ConfirmDialog
        open={dialog?.type === "delete"}
        title={t("确认删除？")}
        description={
          dialog?.type === "delete" && dialog.paths.length === 1
            ? t("将永久删除「{name}」，此操作无法撤销。", { name: baseName(dialog.paths[0]) })
            : t("将永久删除选中的 {count} 项，此操作无法撤销。", { count: dialog?.type === "delete" ? dialog.paths.length : 0 })
        }
        pending={pending}
        onOpenChange={(o) => !o && closeDialog()}
        onConfirm={() => dialog?.type === "delete" && runOp(() => api.fs.remove(dialog.paths))}
      />
      <PreviewDialog item={dialog?.type === "preview" ? dialog.item : null} onOpenChange={(o) => !o && closeDialog()} />
    </div>
  );
}
