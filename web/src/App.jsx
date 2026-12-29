import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { AppLayout } from "@/components/AppLayout";
import { FullPageSpinner } from "@/components/ui/misc";
import { useAuth } from "@/context/AuthContext";
import { useLocale } from "@/lib/i18n";
import { FilesPage } from "@/pages/FilesPage";
import { LoginPage } from "@/pages/LoginPage";
import { MountFormPage } from "@/pages/MountFormPage";
import { MountsPage } from "@/pages/MountsPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SetupPage } from "@/pages/SetupPage";
import { UsersPage } from "@/pages/UsersPage";

function AdminRoute() {
  const { isAdmin, loading } = useAuth();
  if (loading) return <FullPageSpinner />;
  return isAdmin ? <Outlet /> : <Navigate to="/files" replace />;
}

export default function App() {
  const locale = useLocale();
  // Re-mount routes when the language changes so every label is refreshed.
  return (
    <Routes key={locale}>
      <Route path="/setup" element={<SetupPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route element={<AppLayout />}>
        <Route path="/" element={<Navigate to="/files" replace />} />
        <Route path="/files/*" element={<FilesPage />} />
        <Route element={<AdminRoute />}>
          <Route path="/admin/mounts" element={<MountsPage />} />
          <Route path="/admin/mounts/new" element={<MountFormPage />} />
          <Route path="/admin/mounts/:id" element={<MountFormPage />} />
          <Route path="/admin/users" element={<UsersPage />} />
          <Route path="/admin/settings" element={<SettingsPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/files" replace />} />
    </Routes>
  );
}
