import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AuthCard } from "@/components/AuthCard";
import { FullPageSpinner } from "@/components/ui/misc";
import { useAuth } from "@/context/AuthContext";
import { api, ApiError, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";

export function SetupPage() {
  const { info, loading, signIn, refreshInfo } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);

  if (loading) return <FullPageSpinner />;
  if (info?.initialized) return <Navigate to="/login" replace />;

  const submit = async (username, password) => {
    setPending(true);
    try {
      const res = await api.auth.setup(username, password);
      if (!res?.token) throw new ApiError("BAD_RESPONSE", "创建管理员失败：服务端未返回登录凭证");
      signIn(res.token, res.user);
      await refreshInfo();
      toast.success(t("管理员创建成功"));
      navigate("/files", { replace: true });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthCard
      title={t("初始化 {site}", { site: info?.siteTitle || "eo-pan" })}
      description={t("首次使用，请创建管理员账号")}
      submitLabel={pending ? t("创建中") : t("创建管理员")}
      pending={pending}
      confirm
      onSubmit={submit}
    />
  );
}
