import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AuthCard } from "@/components/AuthCard";
import { FullPageSpinner } from "@/components/ui/misc";
import { useAuth } from "@/context/AuthContext";
import { api, ApiError, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";

export function LoginPage() {
  const { info, user, loading, signIn } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);

  if (loading) return <FullPageSpinner />;
  if (info && !info.initialized) return <Navigate to="/setup" replace />;
  if (user && user.role !== "guest") return <Navigate to="/files" replace />;

  const submit = async (username, password) => {
    setPending(true);
    try {
      const res = await api.auth.login(username, password);
      if (!res?.token) throw new ApiError("BAD_RESPONSE", "登录失败：服务端未返回登录凭证");
      signIn(res.token, res.user);
      toast.success(t("登录成功"));
      navigate("/files", { replace: true });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthCard
      title={t("登录 {site}", { site: info?.siteTitle || "eo-pan" })}
      description={t("使用你的账号登录网盘")}
      submitLabel={pending ? t("登录中") : t("登录")}
      pending={pending}
      onSubmit={submit}
      footer={
        info?.guestEnabled && (
          <Link to="/files" className="text-sm text-muted-foreground hover:underline">
            {t("以访客身份浏览")}
          </Link>
        )
      }
    />
  );
}
