import { Download, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/misc";
import { t } from "@/lib/i18n";
import { fileKind, formatBytes, withQuery } from "@/lib/utils";

const TEXT_LIMIT = 200 * 1024;

export function PreviewDialog({ item, onOpenChange }) {
  const open = !!item;
  const [text, setText] = useState("");
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState("");
  const [truncated, setTruncated] = useState(false);

  const kind = item ? fileKind(item.name, item.mime) : "other";

  useEffect(() => {
    if (!item || kind !== "text") return;
    let cancelled = false;
    setText("");
    setTextError("");
    setTruncated(false);
    setTextLoading(true);
    (async () => {
      try {
        const res = await fetch(item.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (blob.size > TEXT_LIMIT) {
          setTruncated(true);
          setText(await blob.slice(0, TEXT_LIMIT).text());
        } else {
          setText(await blob.text());
        }
      } catch (err) {
        if (!cancelled) setTextError(err?.message || t("预览加载失败"));
      } finally {
        if (!cancelled) setTextLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [item, kind]);

  const close = () => onOpenChange(false);
  const downloadUrl = item?.url ? withQuery(item.url, "dl", "1") : "#";

  return (
    <Dialog
      open={open}
      onClose={close}
      size="xl"
      title={item?.name}
      description={item ? `${formatBytes(item.size)} · ${item.mime || ""}` : ""}
      footer={
        item && (
          <>
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className={buttonClass({ variant: "outline", size: "sm" })}
            >
              <ExternalLink /> {t("打开")}
            </a>
            <a href={downloadUrl} className={buttonClass({ size: "sm" })}>
              <Download /> {t("下载")}
            </a>
          </>
        )
      }
    >
      <div className="flex min-h-40 items-center justify-center overflow-hidden rounded-lg bg-muted/40">
        {item && kind === "image" && (
          <img src={item.url} alt={item.name} className="max-h-[68vh] max-w-full object-contain" />
        )}
        {item && kind === "video" && (
          <video src={item.url} controls autoPlay className="max-h-[68vh] w-full rounded-lg bg-black" />
        )}
        {item && kind === "audio" && (
          <div className="w-full p-6">
            <audio src={item.url} controls className="w-full" />
          </div>
        )}
        {item && kind === "pdf" && (
          <iframe src={item.url} title={item.name} className="h-[68vh] w-full rounded-lg border-0 bg-white" />
        )}
        {item && kind === "text" && (
          <div className="max-h-[68vh] w-full overflow-auto">
            {textLoading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
                <Spinner /> {t("文本内容加载中")}
              </div>
            ) : textError ? (
              <div className="py-16 text-center text-sm text-destructive">{textError}</div>
            ) : (
              <>
                {truncated && (
                  <div className="border-b bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground">
                    {t("文本内容过长，仅显示前 200 KB")}
                  </div>
                )}
                <pre className="p-3 text-xs leading-relaxed whitespace-pre-wrap break-words">{text}</pre>
              </>
            )}
          </div>
        )}
        {item && kind === "other" && (
          <div className="py-16 text-center text-sm text-muted-foreground">{t("无法预览此文件")}</div>
        )}
      </div>
    </Dialog>
  );
}
