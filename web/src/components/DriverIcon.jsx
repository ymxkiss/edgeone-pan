import {
  Cloud,
  CloudCog,
  Database,
  FolderTree,
  GitBranch,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  Link2,
  Lock,
  Package,
  Server,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";

const STYLES = {
  blob: { icon: Cloud, cls: "bg-orange-500 text-white" },
  webdav: { icon: Globe, cls: "bg-sky-500 text-white" },
  s3: { icon: Database, cls: "bg-violet-500 text-white" },
  r2: { icon: Database, cls: "bg-amber-500 text-white" },
  openlist: { icon: FolderTree, cls: "bg-emerald-500 text-white" },
  "openlist-share": { icon: FolderTree, cls: "bg-emerald-600 text-white" },
  github: { icon: GitBranch, cls: "bg-slate-800 text-white" },
  "github-releases": { icon: Package, cls: "bg-slate-700 text-white" },
  "cnb-releases": { icon: Package, cls: "bg-slate-700 text-white" },
  autoindex: { icon: Globe, cls: "bg-teal-600 text-white" },
  "url-tree": { icon: Link2, cls: "bg-teal-500 text-white" },
  koofr: { icon: Globe, cls: "bg-blue-600 text-white" },
  ftp: { icon: Server, cls: "bg-cyan-600 text-white" },
  sftp: { icon: Server, cls: "bg-cyan-600 text-white" },
  115: { icon: HardDrive, cls: "bg-blue-500 text-white" },
  "115-open": { icon: HardDrive, cls: "bg-blue-500 text-white" },
  "115-share": { icon: Link2, cls: "bg-blue-400 text-white" },
  123: { icon: HardDrive, cls: "bg-sky-500 text-white" },
  "123-open": { icon: HardDrive, cls: "bg-sky-500 text-white" },
  "123-link": { icon: Link2, cls: "bg-sky-400 text-white" },
  "123-share": { icon: Link2, cls: "bg-sky-400 text-white" },
  aliyundrive: { icon: HardDrive, cls: "bg-orange-500 text-white" },
  "aliyundrive-open": { icon: HardDrive, cls: "bg-orange-500 text-white" },
  "aliyundrive-share": { icon: Link2, cls: "bg-orange-400 text-white" },
  "quark-uc": { icon: HardDrive, cls: "bg-indigo-500 text-white" },
  "quark-open": { icon: HardDrive, cls: "bg-indigo-500 text-white" },
  "baidu-netdisk": { icon: HardDrive, cls: "bg-blue-600 text-white" },
  onedrive: { icon: Cloud, cls: "bg-blue-600 text-white" },
  "onedrive-app": { icon: Cloud, cls: "bg-blue-600 text-white" },
  "google-drive": { icon: Cloud, cls: "bg-yellow-500 text-white" },
  dropbox: { icon: Cloud, cls: "bg-blue-500 text-white" },
  mega: { icon: Cloud, cls: "bg-red-500 text-white" },
  "proton-drive": { icon: Lock, cls: "bg-purple-600 text-white" },
  crypt: { icon: Lock, cls: "bg-rose-600 text-white" },
  alias: { icon: Link2, cls: "bg-emerald-500 text-white" },
  strm: { icon: Layers, cls: "bg-lime-600 text-white" },
  chunk: { icon: Layers, cls: "bg-lime-600 text-white" },
  thunder: { icon: Zap, cls: "bg-blue-500 text-white" },
  "thunder-browser": { icon: Zap, cls: "bg-blue-500 text-white" },
  thunderx: { icon: Zap, cls: "bg-blue-500 text-white" },
  pikpak: { icon: CloudCog, cls: "bg-sky-600 text-white" },
  "pikpak-share": { icon: CloudCog, cls: "bg-sky-500 text-white" },
  "azure-blob": { icon: Database, cls: "bg-blue-600 text-white" },
  "bunny-storage": { icon: Database, cls: "bg-orange-500 text-white" },
  emby: { icon: Server, cls: "bg-green-600 text-white" },
  "netease-music": { icon: KeyRound, cls: "bg-red-500 text-white" },
  yandex_disk: { icon: Cloud, cls: "bg-red-500 text-white" },
  "yandex-disk": { icon: Cloud, cls: "bg-red-500 text-white" },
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
