import { File, FileArchive, FileCode2, FileImage, FileText, Film, Folder, Music } from "lucide-react";
import { cn, fileKind } from "@/lib/utils";

export function FileIcon({ item, className }) {
  if (item.isDir) {
    return <Folder className={cn("size-5 shrink-0 fill-amber-400/80 text-amber-500", className)} />;
  }
  const kind = fileKind(item.name, item.mime);
  const base = cn("size-5 shrink-0", className);
  switch (kind) {
    case "image":
      return <FileImage className={cn(base, "text-rose-500")} />;
    case "video":
      return <Film className={cn(base, "text-violet-500")} />;
    case "audio":
      return <Music className={cn(base, "text-sky-500")} />;
    case "pdf":
      return <FileText className={cn(base, "text-red-500")} />;
    case "text":
      return <FileCode2 className={cn(base, "text-emerald-600 dark:text-emerald-400")} />;
    case "archive":
      return <FileArchive className={cn(base, "text-orange-500")} />;
    default:
      return <File className={cn(base, "text-muted-foreground")} />;
  }
}
