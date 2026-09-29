import { StrictMode, lazy, Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Navigate } from 'react-router-dom';
import './styles/index.css';
import './i18n';
import { BrandLogo } from './ui/BrandLogo';
import { AppShell } from './app/AppShell';
import { useSettings, useSpecialties } from './app/stores';
import { useLearning } from './features/learning/engine';
import { ConfirmHost, ToastHost } from './ui/overlays';
import { LightboxHost } from './ui/Lightbox';
import { NewCaseDialog } from './features/cases/newCase';
import { purgeTrash } from './features/cases/repo';
import { Dashboard } from './features/dashboard/Dashboard';

const Library = lazy(() => import('./features/cases/Library'));
const Editor = lazy(() => import('./features/cases/editor/Editor'));
const SettingsPage = lazy(() => import('./features/settings/SettingsPage'));

function Loading() {
  return (
    <div className="grid h-[60dvh] place-items-center">
      <div className="flex flex-col items-center gap-4">
        <BrandLogo variant="mark" className="h-10 w-auto" />
        <div className="size-6 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    </div>
  );
}

function Root() {
  useEffect(() => {
    void useSettings.getState().load();
    void useSpecialties.getState().load();
    void useLearning.getState().load();
    void purgeTrash();
    void navigator.storage?.persist?.();
  }, []);
  return (
    <>
      <Suspense fallback={<Loading />}>
        <AppShell />
      </Suspense>
      <NewCaseDialog />
      <ConfirmHost />
      <ToastHost />
      <LightboxHost />
    </>
  );
}

const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      { path: '/', element: <Dashboard /> },
      { path: '/cases', element: <Suspense fallback={<Loading />}><Library /></Suspense> },
      { path: '/cases/:id/:step?', element: <Suspense fallback={<Loading />}><Editor /></Suspense> },
      { path: '/settings/:tab?', element: <Suspense fallback={<Loading />}><SettingsPage /></Suspense> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
