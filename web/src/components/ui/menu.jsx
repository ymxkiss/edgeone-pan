import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/**
 * Lightweight dropdown menu positioned with fixed coordinates so it never
 * gets clipped by scroll containers or tables.
 */
export function Menu({ trigger, children, align = "end", className }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const toggle = (e) => {
    e?.stopPropagation?.();
    e?.preventDefault?.();
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const estimatedHeight = 220;
    const openUp = rect.bottom + estimatedHeight > window.innerHeight && rect.top > estimatedHeight;
    setPos({
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      left: align === "end" ? Math.max(8, rect.right) : Math.max(8, rect.left),
      up: openUp,
    });
    setOpen((o) => !o);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (menuRef.current?.contains(e.target)) return;
      if (triggerRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  return (
    <>
      <span ref={triggerRef} onClick={toggle} className="inline-flex">
        {trigger}
      </span>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              top: pos.top,
              left: pos.left,
              transform: `translate(${align === "end" ? "-100%" : "0"}, ${pos.up ? "-100%" : "0"})`,
            }}
            className={cn(
              "eo-zoom-in fixed z-[80] min-w-44 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-lg",
              className,
            )}
          >
            {typeof children === "function" ? children(() => setOpen(false)) : children}
          </div>,
          document.body,
        )}
    </>
  );
}

export function MenuItem({ icon, children, onSelect, destructive, disabled, className }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onSelect?.();
      }}
      className={cn(
        "flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
        destructive && "text-destructive hover:bg-destructive/10 hover:text-destructive",
        className,
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
    </button>
  );
}

export function MenuSeparator() {
  return <div className="-mx-1 my-1 h-px bg-border" />;
}
