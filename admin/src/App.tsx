import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';

import { ApiError } from './api/http';
import type { Permission } from './api/types';
import { SessionProvider, useSession } from './auth/session';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import type { ConsoleConfig } from './config';
import { I18nProvider } from './i18n/I18n';
import { NotFoundPage } from './pages/NotFoundPage';
import { SignInPage } from './pages/SignInPage';

// Each page is its own file, fetched when first opened: sign-in and the first page load less, and
// a deploy that changes one page leaves the others cached in the browser.
const AuditPage = lazy(() => import('./pages/AuditPage').then((m) => ({ default: m.AuditPage })));
const BillingPage = lazy(() => import('./pages/BillingPage').then((m) => ({ default: m.BillingPage })));
const CoinPricesPage = lazy(() => import('./pages/CoinPricesPage').then((m) => ({ default: m.CoinPricesPage })));
const BillingPolicyPage = lazy(() => import('./pages/BillingPolicyPage').then((m) => ({ default: m.BillingPolicyPage })));
const DestinationsPage = lazy(() => import('./pages/DestinationsPage').then((m) => ({ default: m.DestinationsPage })));
const EditorialMediaPage = lazy(() => import('./pages/EditorialMediaPage').then((m) => ({ default: m.EditorialMediaPage })));
const ContentPage = lazy(() => import('./pages/content/ContentPage').then((m) => ({ default: m.ContentPage })));
const GuideEditPage = lazy(() => import('./pages/content/GuideEditPage').then((m) => ({ default: m.GuideEditPage })));
const TourEditPage = lazy(() => import('./pages/content/TourEditPage').then((m) => ({ default: m.TourEditPage })));
const OpsPage = lazy(() => import('./pages/OpsPage').then((m) => ({ default: m.OpsPage })));
const OverviewPage = lazy(() => import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage })));
const ProviderDetailPage = lazy(() => import('./pages/ProviderDetailPage').then((m) => ({ default: m.ProviderDetailPage })));
const ProvidersPage = lazy(() => import('./pages/ProvidersPage').then((m) => ({ default: m.ProvidersPage })));
const ReportDetailPage = lazy(() => import('./pages/ReportDetailPage').then((m) => ({ default: m.ReportDetailPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const RewardsPage = lazy(() => import('./pages/RewardsPage').then((m) => ({ default: m.RewardsPage })));
const SafetyPage = lazy(() => import('./pages/SafetyPage').then((m) => ({ default: m.SafetyPage })));
const StaffPage = lazy(() => import('./pages/StaffPage').then((m) => ({ default: m.StaffPage })));
const UserDetailPage = lazy(() => import('./pages/UserDetailPage').then((m) => ({ default: m.UserDetailPage })));
const UsersPage = lazy(() => import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })));

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Client errors (403, 404, 400) won't change on a retry; network and server errors may.
        retry: (count, error) =>
          count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
        refetchOnWindowFocus: false,
        staleTime: 15_000,
      },
    },
  });
}

/** A page the signed-in role may open; others see "not found" (the API checks again). */
function Allowed({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { can } = useSession();
  return can(permission) ? <>{children}</> : <NotFoundPage />;
}

export function ConsoleRoutes() {
  return (
    <Suspense fallback={<Loading />}>
    <Routes>
      <Route path="/" element={<Allowed permission="users.read"><OverviewPage /></Allowed>} />
      <Route
        path="/reports"
        element={<Allowed permission="moderation.reports.read"><ReportsPage /></Allowed>}
      />
      <Route
        path="/reports/:id"
        element={<Allowed permission="moderation.reports.read"><ReportDetailPage /></Allowed>}
      />
      <Route
        path="/providers"
        element={<Allowed permission="providers.verify"><ProvidersPage /></Allowed>}
      />
      <Route
        path="/providers/:id"
        element={<Allowed permission="providers.verify"><ProviderDetailPage /></Allowed>}
      />
      <Route
        path="/content"
        element={<Allowed permission="content.destinations.write"><ContentPage /></Allowed>}
      />
      <Route
        path="/content/guides/:id"
        element={<Allowed permission="content.destinations.write"><GuideEditPage /></Allowed>}
      />
      <Route
        path="/content/tours/:id"
        element={<Allowed permission="content.destinations.write"><TourEditPage /></Allowed>}
      />
      <Route path="/users" element={<Allowed permission="users.read"><UsersPage /></Allowed>} />
      <Route path="/users/:id" element={<Allowed permission="users.read"><UserDetailPage /></Allowed>} />
      <Route path="/billing" element={<Allowed permission="entitlements.grant"><BillingPage /></Allowed>} />
      <Route
        path="/billing/policy"
        element={<Allowed permission="billing.configure"><BillingPolicyPage /></Allowed>}
      />
      <Route
        path="/billing/coins"
        element={<Allowed permission="billing.configure"><CoinPricesPage /></Allowed>}
      />
      <Route
        path="/destinations"
        element={<Allowed permission="content.destinations.write"><DestinationsPage /></Allowed>}
      />
      <Route
        path="/media"
        element={<Allowed permission="content.destinations.write"><EditorialMediaPage /></Allowed>}
      />
      <Route
        path="/rewards"
        element={<Allowed permission="content.rewards.review"><RewardsPage /></Allowed>}
      />
      <Route
        path="/privacy"
        element={<Allowed permission="privacy.requests.manage"><PrivacyPage /></Allowed>}
      />
      <Route path="/safety" element={<Allowed permission="safety.filters.manage"><SafetyPage /></Allowed>} />
      <Route path="/ops" element={<Allowed permission="audit.read"><OpsPage /></Allowed>} />
      <Route path="/audit" element={<Allowed permission="audit.read"><AuditPage /></Allowed>} />
      <Route path="/staff" element={<Allowed permission="roles.assign"><StaffPage /></Allowed>} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
    </Suspense>
  );
}

function Gate() {
  const { state } = useSession();
  const queryClient = useQueryClient();
  useEffect(() => {
    // Nothing one staff member loaded stays in memory for the next sign-in.
    if (state.status === 'signed_out') queryClient.clear();
  }, [state.status, queryClient]);
  if (state.status === 'restoring') {
    return (
      <div className="auth-screen">
        <Loading />
      </div>
    );
  }
  if (state.status === 'signed_out') return <SignInPage notice={state.notice} />;
  return (
    <Layout>
      <ConsoleRoutes />
    </Layout>
  );
}

export function App({ config }: { config: ConsoleConfig }) {
  const [queryClient] = useState(makeQueryClient);
  return (
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider config={config}>
          <BrowserRouter>
            <Gate />
          </BrowserRouter>
        </SessionProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
}
