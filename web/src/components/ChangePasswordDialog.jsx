import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { useAuth } from "@/context/AuthContext";
import { api, ApiError, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";

export function ChangePasswordDialog({ open, onOpenChange }) {
  const { user, signIn } = useAuth();
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const close = () => {
    if (pending) return;
    setOldPassword("");
    setNewPassword("");
    setConfirm("");
    setError("");
    onOpenChange(false);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (newPassword.length < 6) return setError(t("密码至少 6 位"));
    if (newPassword !== confirm) return setError(t("两次输入的密码不一致"));
    setPending(true);
    try {
      const res = await api.auth.password(oldPassword, newPassword);
      if (!res?.token) throw new ApiError("BAD_RESPONSE", "修改密码失败：服务端未返回登录凭证");
      signIn(res.token, user);
      toast.success(t("密码修改成功"));
      close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onClose={close} title={t("修改密码")} size="sm">
      <form onSubmit={submit} className="grid gap-4">
        <Field label={t("原密码")} htmlFor="cp-old">
          <Input id="cp-old" type="password" autoComplete="current-password" required value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} />
        </Field>
        <Field label={t("新密码")} htmlFor="cp-new">
          <Input id="cp-new" type="password" autoComplete="new-password" required minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        </Field>
        <Field label={t("确认密码")} htmlFor="cp-confirm">
          <Input id="cp-confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={close} disabled={pending}>
            {t("取消")}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? t("保存中") : t("保存")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
