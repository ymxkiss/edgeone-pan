import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/files/dialogs";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Badge, PageHeader, Spinner, Switch } from "@/components/ui/misc";
import { useAuth } from "@/context/AuthContext";
import { api, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";

const EMPTY_FORM = {
  username: "",
  password: "",
  role: "user",
  basePath: "/",
  write: true,
  canDelete: false,
  disabled: false,
};

function UserDialog({ open, user, onClose, onSaved }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const isEdit = !!user;

  useEffect(() => {
    if (!open) return;
    setError("");
    if (user) {
      setForm({
        username: user.username,
        password: "",
        role: user.role,
        basePath: user.basePath || "/",
        write: !!user.perms?.write,
        canDelete: !!user.perms?.delete,
        disabled: !!user.disabled,
      });
    } else {
      setForm(EMPTY_FORM);
    }
  }, [open, user]);

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (!isEdit && form.password.length < 6) return setError(t("密码至少 6 位"));
    if (isEdit && form.password && form.password.length < 6) return setError(t("密码至少 6 位"));
    setPending(true);
    try {
      const payload = {
        username: form.username.trim(),
        role: form.role,
        basePath: form.basePath.trim() || "/",
        perms: { write: form.write, delete: form.canDelete, share: false },
        disabled: form.disabled,
      };
      if (form.password) payload.password = form.password;
      if (isEdit) {
        await api.admin.updateUser(user.id, payload);
        toast.success(t("用户已更新"));
      } else {
        await api.admin.createUser(payload);
        toast.success(t("用户已创建"));
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !pending && onClose()} title={isEdit ? t("编辑用户") : t("新建用户")} size="md">
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("用户名")} htmlFor="u-username" required>
            <Input id="u-username" value={form.username} onChange={(e) => set({ username: e.target.value })} autoComplete="off" required />
          </Field>
          <Field label={t("密码")} htmlFor="u-password" required={!isEdit}>
            <Input
              id="u-password"
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => set({ password: e.target.value })}
              placeholder={isEdit ? t("密码（编辑时留空表示不修改）") : undefined}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("角色")} htmlFor="u-role">
            <Select id="u-role" value={form.role} onChange={(e) => set({ role: e.target.value })}>
              <option value="user">{t("用户")}</option>
              <option value="admin">{t("管理员")}</option>
            </Select>
          </Field>
          <Field label={t("根目录")} htmlFor="u-base" help={t("根目录（用户只能访问该目录）")}>
            <Input id="u-base" value={form.basePath} onChange={(e) => set({ basePath: e.target.value })} placeholder="/" className="font-mono" />
          </Field>
        </div>
        <div className="grid gap-2">
          <span className="text-sm font-medium">{t("权限")}</span>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <span className="text-sm">{t("允许写入")}</span>
              <Switch checked={form.write} onCheckedChange={(v) => set({ write: v })} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <span className="text-sm">{t("允许删除")}</span>
              <Switch checked={form.canDelete} onCheckedChange={(v) => set({ canDelete: v })} />
            </div>
          </div>
        </div>
        {isEdit && (
          <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <span className="text-sm">{t("禁用账号")}</span>
            <Switch checked={form.disabled} onCheckedChange={(v) => set({ disabled: v })} />
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {t("取消")}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            {pending ? t("保存中") : isEdit ? t("保存修改") : t("创建用户")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      setUsers(await api.admin.users());
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.admin.deleteUser(deleteTarget.id);
      toast.success(t("用户已删除"));
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <PageHeader title={t("用户管理")} description={t("每个用户只能访问自己的根目录，可单独控制读、写、删除权限。")}>
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setDialogOpen(true);
          }}
        >
          <Plus /> {t("新建用户")}
        </Button>
      </PageHeader>

      {error && <p className="mb-4 text-sm text-destructive">{error}</p>}

      {!users && !error && (
        <div className="flex justify-center py-16">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      )}

      {users && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">{t("用户名")}</th>
                <th className="px-3 py-2 font-medium">{t("角色")}</th>
                <th className="px-3 py-2 font-medium">{t("根目录")}</th>
                <th className="px-3 py-2 font-medium">{t("权限")}</th>
                <th className="px-3 py-2 font-medium">{t("状态")}</th>
                <th className="w-24 px-3 py-2 text-right font-medium">{t("操作")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-muted/30">
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <div className="flex size-7 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground uppercase">
                        {u.username.slice(0, 1)}
                      </div>
                      <span className="font-medium">{u.username}</span>
                      {u.id === me?.id && <Badge variant="outline">{t("当前账号")}</Badge>}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge variant={u.role === "admin" ? "default" : "secondary"}>
                      {u.role === "admin" ? t("管理员") : t("用户")}
                    </Badge>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-xs">{u.basePath || "/"}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {u.role === "admin" ? (
                        <Badge variant="muted">{t("全部权限")}</Badge>
                      ) : (
                        <>
                          <Badge variant="muted">{t("只读")}</Badge>
                          {u.perms?.write && <Badge variant="muted">{t("写入")}</Badge>}
                          {u.perms?.delete && <Badge variant="muted">{t("删除")}</Badge>}
                        </>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    {u.disabled ? <Badge variant="destructive">{t("禁用")}</Badge> : <Badge variant="success">{t("已启用")}</Badge>}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("编辑")}
                        title={t("编辑")}
                        onClick={() => {
                          setEditing(u);
                          setDialogOpen(true);
                        }}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-destructive hover:text-destructive"
                        aria-label={t("删除")}
                        title={t("删除")}
                        disabled={u.id === me?.id}
                        onClick={() => setDeleteTarget(u)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <UserDialog
        open={dialogOpen}
        user={editing}
        onClose={() => setDialogOpen(false)}
        onSaved={() => {
          load();
        }}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        title={t("确认删除用户")}
        description={t("确定删除用户「{name}」吗？该用户将无法再登录。", { name: deleteTarget?.username || "" })}
        pending={deleting}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        onConfirm={remove}
      />
    </div>
  );
}
