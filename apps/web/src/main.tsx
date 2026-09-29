import { StrictMode, lazy, Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Navigate } from 'react-router-dom';
import './styles/index.css';
import './i18n';
import { Loading } from './ui/Loading';
import { AppShell } from './app/AppShell';
import { loadUserState, resetUserState } from './app/userState';
import { ConfirmHost, ToastHost } from './ui/overlays';
import { LightboxHost } from './ui/Lightbox';
import { NewCaseDialog } from './features/cases/newCase';
import { QuotaDialog } from './features/sync/QuotaDialog';
import { CheckoutHost } from './features/billing/CheckoutDialog';
import { Dashboard } from './features/dashboard/Dashboard';
import { AuthGate, PublicOnly } from './features/auth/AuthGate';
import { AdminOnly } from './features/auth/AdminOnly';
import { startSession } from './features/auth/session';
import LoginPage from './features/auth/LoginPage';
import RegisterPage from './features/auth/RegisterPage';
import ForgotPage from './features/auth/ForgotPage';
import ResetPage from './features/auth/ResetPage';
import VerifyEmailPage from './features/auth/VerifyEmailPage';

const Library = lazy(() => import('./features/cases/Library'));
const Editor = lazy(() => import('./features/cases/editor/Editor'));
const SettingsPage = lazy(() => import('./features/settings/SettingsPage'));
const SubscriptionPage = lazy(() => import('./features/subscription/SubscriptionPage'));
const AdminRequestsPage = lazy(() => import('./features/admin/AdminRequestsPage'));

/**
 * The signed-in app. It only mounts after the dentist's own database is open, and it is keyed by user id
 * (see AuthGate) so switching account remounts everything against the new database.
 */
function Root() {
  useEffect(() => {
    loadUserState();
    void navigator.storage?.persist?.();
    return resetUserState;
  }, []);
  return (
    <>
      <Suspense fallback={<Loading />}>
        <AppShell />
      </Suspense>
      <NewCaseDialog />
      <QuotaDialog />
      <CheckoutHost />
      <ConfirmHost />
      <ToastHost />
      <LightboxHost />
    </>
  );
}

const router = createBrowserRouter([
  { path: '/login', element: <PublicOnly><LoginPage /></PublicOnly> },
  { path: '/register', element: <PublicOnly><RegisterPage /></PublicOnly> },
  { path: '/forgot-password', element: <PublicOnly><ForgotPage /></PublicOnly> },
  { path: '/reset-password', element: <ResetPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  {
    element: <AuthGate>{(userId) => <Root key={userId} />}</AuthGate>,
    children: [
      { path: '/', element: <Dashboard /> },
      { path: '/cases', element: <Suspense fallback={<Loading />}><Library /></Suspense> },
      { path: '/cases/:id/:step?', element: <Suspense fallback={<Loading />}><Editor /></Suspense> },
      { path: '/settings/:tab?', element: <Suspense fallback={<Loading />}><SettingsPage /></Suspense> },
      { path: '/subscription', element: <Suspense fallback={<Loading />}><SubscriptionPage /></Suspense> },
      { path: '/admin/requests', element: <AdminOnly><Suspense fallback={<Loading />}><AdminRequestsPage /></Suspense></AdminOnly> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

// Read the saved sign-in (offline-safe), then keep it fresh in the background.
startSession();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
