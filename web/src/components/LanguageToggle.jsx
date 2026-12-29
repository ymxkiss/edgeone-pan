import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t, toggleLocale, useLocale } from "@/lib/i18n";

export function LanguageToggle() {
  const locale = useLocale();
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={t("切换语言")}
      title={t("切换语言")}
      className="gap-1.5 px-2"
      onClick={toggleLocale}
    >
      <Languages />
      <span className="text-xs font-medium">{locale === "zh" ? "EN" : "中文"}</span>
    </Button>
  );
}
