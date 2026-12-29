import { ArrowDown, ArrowUp, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem } from "@/components/ui/menu";
import { t } from "@/lib/i18n";
import { cn, fileKind, formatBytes, formatDate } from "@/lib/utils";
import { FileIcon } from "./FileIcon";

export function sortItems(items, sort) {
  const dir = sort.desc ? -1 : 1;
  return [...items].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    let r = 0;
    if (sort.key === "size") r = (a.size || 0) - (b.size || 0);
    else if (sort.key === "modified") r = (a.modified || 0) - (b.modified || 0);
    else r = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    return r * dir;
  });
}

function Check({ checked, onChange, indeterminate }) {
  return (
    <input
      type="checkbox"
      checked={checked}
      ref={(el) => {
        if (el) el.indeterminate = !!indeterminate;
      }}
      onChange={(e) => onChange(e.target.checked)}
      onClick={(e) => e.stopPropagation()}
      className="size-4 shrink-0 cursor-pointer accent-primary"
    />
  );
}

function RowMenu({ item, menuFor }) {
  const node = menuFor?.(item);
  if (!node) return null;
  return (
    <Menu
      align="end"
      trigger={
        <Button variant="ghost" size="icon-sm" aria-label={t("操作")}>
          <MoreHorizontal />
        </Button>
      }
    >
      {() => node}
    </Menu>
  );
}

function SortButton({ label, sortKey, sort, onSortChange, className }) {
  const active = sort.key === sortKey;
  return (
    <button
      type="button"
      onClick={() => onSortChange({ key: sortKey, desc: active ? !sort.desc : false })}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
        active && "text-foreground",
        className,
      )}
    >
      {label}
      {active && (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
    </button>
  );
}

function Skeleton({ view }) {
  if (view === "grid") {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="aspect-[4/3] animate-pulse rounded-xl border bg-muted/50" />
        ))}
      </div>
    );
  }
  return (
    <div className="grid gap-1">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-10 animate-pulse rounded-md bg-muted/50" />
      ))}
    </div>
  );
}

function GridThumb({ item }) {
  const [failed, setFailed] = useState(false);
  const isImage = !item.isDir && fileKind(item.name, item.mime) === "image" && item.url && !failed;
  if (isImage) {
    return (
      <img
        src={item.url}
        alt={item.name}
        loading="lazy"
        onError={() => setFailed(true)}
        className="size-full rounded-lg object-cover"
      />
    );
  }
  return <FileIcon item={item} className="size-9" />;
}

export function FileView({ items, loading, view, sort, onSortChange, onOpen, menuFor, selection, emptyText }) {
  if (loading && !items) return <Skeleton view={view} />;

  const list = items || [];
  const allSelected = selection && list.length > 0 && list.every((i) => selection.selected.has(i.path));
  const someSelected = selection && list.some((i) => selection.selected.has(i.path));

  if (!loading && list.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed py-20 text-center text-sm text-muted-foreground">
        <FileIcon item={{ isDir: true }} className="size-10 opacity-60" />
        <p>{emptyText}</p>
      </div>
    );
  }

  if (view === "grid") {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {list.map((item) => {
          const selected = selection?.selected.has(item.path);
          return (
            <div
              key={item.path}
              onClick={() => onOpen(item)}
              className={cn(
                "group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card transition-all hover:border-ring/60 hover:shadow-md",
                selected && "border-primary ring-2 ring-primary/30",
              )}
            >
              <div className="relative flex aspect-[4/3] items-center justify-center bg-muted/40 p-3">
                <GridThumb item={item} />
                {selection && (
                  <div className="absolute top-2 left-2 opacity-0 transition-opacity group-hover:opacity-100 data-[checked=true]:opacity-100" data-checked={selected}>
                    <Check
                      checked={!!selected}
                      onChange={(checked) => selection.onToggle(item.path, checked)}
                    />
                  </div>
                )}
                {item.mountPoint && (
                  <span className="absolute top-2 right-2 rounded bg-background/90 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground shadow-sm">
                    {t("挂载点")}
                  </span>
                )}
                <div className="absolute right-1 bottom-1 opacity-0 transition-opacity group-hover:opacity-100">
                  <RowMenu item={item} menuFor={menuFor} />
                </div>
              </div>
              <div className="grid gap-0.5 border-t px-2.5 py-2">
                <span className="truncate text-sm font-medium" title={item.name}>
                  {item.name}
                </span>
                <span className="text-xs text-muted-foreground">
                  {item.isDir ? (item.mountPoint ? t("挂载点") : t("文件夹")) : formatBytes(item.size)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex h-9 items-center gap-2 border-b bg-muted/40 px-3 text-xs text-muted-foreground">
        {selection && (
          <Check
            checked={!!allSelected}
            indeterminate={!allSelected && someSelected}
            onChange={(checked) => selection.onToggleAll(checked)}
          />
        )}
        <SortButton label={t("名称")} sortKey="name" sort={sort} onSortChange={onSortChange} className="flex-1" />
        <div className="hidden w-24 justify-end sm:flex">
          <SortButton label={t("大小")} sortKey="size" sort={sort} onSortChange={onSortChange} />
        </div>
        <div className="hidden w-36 justify-end md:flex">
          <SortButton label={t("修改时间")} sortKey="modified" sort={sort} onSortChange={onSortChange} />
        </div>
        <div className="w-8 shrink-0" />
      </div>
      <div className="divide-y">
        {list.map((item) => {
          const selected = selection?.selected.has(item.path);
          return (
            <div
              key={item.path}
              onDoubleClick={() => onOpen(item)}
              className={cn(
                "group flex h-10 items-center gap-2 px-3 text-sm transition-colors hover:bg-muted/50",
                selected && "bg-primary/5",
              )}
            >
              {selection && (
                <Check checked={!!selected} onChange={(checked) => selection.onToggle(item.path, checked)} />
              )}
              <FileIcon item={item} />
              <button
                type="button"
                onClick={() => onOpen(item)}
                className="min-w-0 flex-1 cursor-pointer truncate text-left font-medium hover:underline"
                title={item.name}
              >
                {item.name}
              </button>
              {item.mountPoint && (
                <span className="hidden shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline">
                  {t("挂载点")}
                </span>
              )}
              <div className="hidden w-24 shrink-0 text-right text-xs text-muted-foreground sm:block">
                {item.isDir ? "—" : formatBytes(item.size)}
              </div>
              <div className="hidden w-36 shrink-0 text-right text-xs text-muted-foreground md:block">
                {formatDate(item.modified)}
              </div>
              <div className="flex w-8 shrink-0 justify-end">
                <RowMenu item={item} menuFor={menuFor} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
