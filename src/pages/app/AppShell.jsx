import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { AppNoIndex, AuthFrame } from '@/components/app/AppChrome';
import { AppAuthProvider } from '@/components/app/AppAuth';
import { RequireArea } from '@/components/app/AppLayout';
import { ForgotPassword, Login, Mfa, ResetPassword, Signup } from '@/pages/app/AuthPages';
import { ClientCompany, ClientOverview, SecurityPage } from '@/pages/app/ClientPages';
import { ClientBeneficiaries, ClientHistory, ClientRequests } from '@/pages/app/ClientMoney';
import { AdminDisputes, ClientTeam, RequestDetail } from '@/pages/app/TeamDeals';
import {
  AdminAudit, AdminBeneficiaries, AdminCompanies, AdminCompany, AdminEmails, AdminFees, AdminHistory, AdminOverview, AdminRequests,
} from '@/pages/app/AdminPages';
import { ClientTrades, MarketBoard, MarketMine, TradeRoom } from '@/pages/app/Marketplace';
import { AdminMarket, AdminTrade } from '@/pages/app/AdminMarketplace';
import AdminCompliance from '@/pages/app/AdminCompliance';
import AdminLeads from '@/pages/app/AdminLeads';
import AdminAnalytics from '@/pages/app/AdminAnalytics';
import AdminCommission from '@/pages/app/AdminCommission';
import { AdminSupport, ClientSupport } from '@/pages/app/Support';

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
          <Route path="beneficiaries" element={<ClientBeneficiaries />} />
          <Route path="requests" element={<ClientRequests />} />
          <Route path="requests/:id" element={<RequestDetail />} />
          <Route path="team" element={<ClientTeam />} />
          <Route path="support" element={<ClientSupport />} />
          <Route path="history" element={<ClientHistory />} />
          <Route path="market" element={<MarketBoard />} />
          <Route path="market/mine" element={<MarketMine />} />
          <Route path="trades" element={<ClientTrades />} />
          <Route path="trades/:id" element={<TradeRoom />} />
          <Route path="security" element={<SecurityPage />} />
        </Route>
        <Route path="admin" element={<RequireArea area="admin" />}>
          <Route index element={<AdminOverview />} />
          <Route path="analytics" element={<AdminAnalytics />} />
          <Route path="commission" element={<AdminCommission />} />
          <Route path="leads" element={<AdminLeads />} />
          <Route path="companies" element={<AdminCompanies />} />
          <Route path="companies/:id" element={<AdminCompany />} />
          <Route path="compliance" element={<AdminCompliance />} />
          <Route path="beneficiaries" element={<AdminBeneficiaries />} />
          <Route path="requests" element={<AdminRequests />} />
          <Route path="requests/:id" element={<RequestDetail admin />} />
          <Route path="disputes" element={<AdminDisputes />} />
          <Route path="support" element={<AdminSupport />} />
          <Route path="market" element={<AdminMarket />} />
          <Route path="market/trades/:id" element={<AdminTrade />} />
          <Route path="history" element={<AdminHistory />} />
          <Route path="fees" element={<AdminFees />} />
          <Route path="emails" element={<AdminEmails />} />
          <Route path="audit" element={<AdminAudit />} />
          <Route path="security" element={<SecurityPage />} />
        </Route>
        <Route path="home" element={<Navigate to="/app" replace />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AppAuthProvider>
  );
}
