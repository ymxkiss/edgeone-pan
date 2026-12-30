import { Cloud, Database, FolderTree, GitBranch, Globe, Package } from "lucide-react";
import { cn } from "@/lib/utils";

const STYLES = {
  blob: { icon: Cloud, cls: "bg-orange-500 text-white" },
  webdav: { icon: Globe, cls: "bg-sky-500 text-white" },
  s3: { icon: Database, cls: "bg-violet-500 text-white" },
  openlist: { icon: FolderTree, cls: "bg-emerald-500 text-white" },
  github: { icon: GitBranch, cls: "bg-slate-800 text-white" },
  "github-releases": { icon: Package, cls: "bg-slate-700 text-white" },
  autoindex: { icon: Globe, cls: "bg-teal-600 text-white" },
  koofr: { icon: Globe, cls: "bg-blue-600 text-white" },
};

const FALLBACK = { icon: FolderTree, cls: "bg-emerald-500 text-white" };

export function DriverIcon({ name, className, size = "md" }) {
  const style = STYLES[name] || FALLBACK;
  const Icon = style.icon;
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg",
        size === "sm" ? "size-8" : size === "lg" ? "size-10" : "size-9",
        style.cls,
        className,
      )}
    >
      <Icon className={size === "sm" ? "size-4" : "size-5"} />
    </div>
  );
}
