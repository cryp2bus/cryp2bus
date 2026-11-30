import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { AppNoIndex, AuthFrame } from '@/components/app/AppChrome';
import { AppAuthProvider } from '@/components/app/AppAuth';
import { RequireArea } from '@/components/app/AppLayout';
import { ForgotPassword, Login, Mfa, ResetPassword, Signup } from '@/pages/app/AuthPages';
import { ClientCompany, ClientOverview, ClientRequests, SecurityPage } from '@/pages/app/ClientPages';
import { AdminAudit, AdminCompanies, AdminCompany, AdminOverview, AdminRequests } from '@/pages/app/AdminPages';

function NotFound() {
  return (
    <AuthFrame title="Page not found">
      <Link className="text-electric hover:underline" to="/app">Back to the cabinet</Link>
    </AuthFrame>
  );
}

/**
 * Cryp2bus business cabinet and back office (release 1).
 * Not linked from the website and marked noindex until launch.
 */
export default function AppShell() {
  return (
    <AppAuthProvider>
      <AppNoIndex />
      <Routes>
        <Route path="login" element={<Login />} />
        <Route path="signup" element={<Signup />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path="reset-password" element={<ResetPassword />} />
        <Route path="mfa" element={<Mfa />} />
        <Route element={<RequireArea area="client" />}>
          <Route index element={<ClientOverview />} />
          <Route path="company" element={<ClientCompany />} />
          <Route path="requests" element={<ClientRequests />} />
          <Route path="security" element={<SecurityPage />} />
        </Route>
        <Route path="admin" element={<RequireArea area="admin" />}>
          <Route index element={<AdminOverview />} />
          <Route path="companies" element={<AdminCompanies />} />
          <Route path="companies/:id" element={<AdminCompany />} />
          <Route path="requests" element={<AdminRequests />} />
          <Route path="audit" element={<AdminAudit />} />
          <Route path="security" element={<SecurityPage />} />
        </Route>
        <Route path="home" element={<Navigate to="/app" replace />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AppAuthProvider>
  );
}
