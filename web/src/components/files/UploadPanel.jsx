import { CheckCircle2, CircleAlert, Loader2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { cn, formatBytes } from "@/lib/utils";

export function UploadPanel({ uploads, onDismiss, onClearFinished }) {
  if (!uploads.length) return null;
  const active = uploads.filter((u) => u.status === "uploading").length;
  const finished = uploads.filter((u) => u.status !== "uploading").length;

  return (
    <div className="eo-slide-up fixed right-4 bottom-4 z-40 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border bg-background shadow-xl">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Upload className="size-4 text-muted-foreground" />
        <span className="text-sm font-medium">
          {active > 0 ? `${t("上传中")} ${uploads.length - active}/${uploads.length}` : t("上传队列")}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {finished > 0 && (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onClearFinished}>
              {t("清除已完成")}
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" className="size-7" aria-label={t("关闭")} onClick={onDismiss}>
            <X />
          </Button>
        </div>
      </div>
      <div className="max-h-64 divide-y overflow-y-auto">
        {uploads.map((u) => (
          <div key={u.id} className="grid gap-1.5 px-3 py-2">
            <div className="flex items-center gap-2">
              {u.status === "uploading" && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />}
              {u.status === "done" && <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />}
              {u.status === "error" && <CircleAlert className="size-4 shrink-0 text-destructive" />}
              <span className="min-w-0 flex-1 truncate text-sm" title={u.name}>
                {u.name}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(u.size)}</span>
            </div>
            {u.status === "uploading" && (
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-200"
                  style={{ width: `${Math.max(4, Math.round((u.progress || 0) * 100))}%` }}
                />
              </div>
            )}
            {u.status === "error" && <p className={cn("text-xs text-destructive")}>{u.error || t("上传失败")}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
