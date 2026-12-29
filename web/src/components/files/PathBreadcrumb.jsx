import { ChevronRight, Home } from "lucide-react";
import { Fragment } from "react";
import { t } from "@/lib/i18n";
import { cn, joinPath } from "@/lib/utils";

export function PathBreadcrumb({ path, onNavigate }) {
  const segments = path.split("/").filter(Boolean);
  const crumbs = [{ name: t("文件"), path: "/" }];
  let acc = "";
  for (const seg of segments) {
    acc += "/" + seg;
    crumbs.push({ name: seg, path: acc });
  }

  return (
    <nav className="flex min-w-0 flex-wrap items-center gap-0.5 text-sm" aria-label="breadcrumb">
      {crumbs.map((c, i) => {
        const last = i === crumbs.length - 1;
        return (
          <Fragment key={c.path}>
            {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/70" />}
            <button
              type="button"
              onClick={() => !last && onNavigate(c.path)}
              className={cn(
                "flex max-w-48 cursor-pointer items-center gap-1 truncate rounded px-1.5 py-0.5 transition-colors",
                last
                  ? "font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
              title={c.path}
            >
              {i === 0 && <Home className="size-3.5 shrink-0" />}
              <span className="truncate">{c.name}</span>
            </button>
          </Fragment>
        );
      })}
    </nav>
  );
}

export function joinUserPath(base, name) {
  return joinPath(base, name);
}
