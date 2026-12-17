// Must stay the first import: a visit to `www.` leaves for the main address before anything of the app runs (see the file).
import { movingAway } from './app/oneAddress';
// ...and this one second: the question "which build is live?" goes out before the rest of the app is even read (see app/openUpdate.ts).
import './app/openFetchEarly';
import { StrictMode, Suspense, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Navigate, Outlet, type RouteObject } from 'react-router-dom';
import './styles/index.css';
import './i18n';
import { Loading } from './ui/Loading';
import { startKeyboardSafe } from './app/keyboardSafe';
import { startNumberingChoice } from './features/prefs/numberingChoice';
import { initMotion } from './features/motion/motion';
import { bindFramerMotion } from './features/motion/framer';
import { RadixDirection } from './app/RadixDirection';
import { startAppUpdate } from './app/appUpdate';
import { openUpdateCheck } from './app/openUpdate';
import { RouteTracker } from './features/diagnostics/router';
import { registerUpdateFlushes } from './app/updateFlushes';
import { InterruptedNotice } from './app/InterruptedNotice';
import { startDiagnostics } from './features/drive/diag/start';
import { ResumeAfterUpdate } from './app/ResumeAfterUpdate';
import { lazyRoute as lazy, startChunkRecovery } from './app/chunkRecovery';
import { startHeavyWarm } from './app/heavyWarm';
import { startWheelScrollX } from './app/wheelScrollX';
import { PhotoHealthBanner } from './features/photos/health/PhotoHealthBanner';
import { AppShell } from './app/AppShell';
import { loadUserState, resetUserState } from './app/userState';
import { startSignOutReset } from './app/signOutReset';
import { ConfirmHost, ToastHost } from './ui/overlays';
import { ErrorBoundary, PageBoundary, RouteError } from './ui/ErrorBoundary';
import { startGlobalErrors } from './lib/globalErrors';
import { LightboxHost } from './ui/Lightbox';
import { NewCaseDialog } from './features/cases/newCase';
import { QuotaDialog } from './features/sync/QuotaDialog';
import { CheckoutHost } from './features/billing/CheckoutDialog';
import { FirstRun } from './features/sample/FirstRun';
import { AddCasesHost } from './features/billing/AddCasesDialog';
import { Dashboard } from './features/dashboard/Dashboard';
import { AuthGate, PublicOnly } from './features/auth/AuthGate';
import { AdminOnly } from './features/auth/AdminOnly';
import { startSession } from './features/auth/session';
import LoginPage from './features/auth/LoginPage';
import RegisterPage from './features/auth/RegisterPage';
import ForgotPage from './features/auth/ForgotPage';
import ResetPage from './features/auth/ResetPage';
import VerifyEmailPage from './features/auth/VerifyEmailPage';
import ConfirmEmailPage from './features/auth/ConfirmEmailPage';
import UnsubscribePage from './features/auth/UnsubscribePage';
import StaffInvitePage from './features/auth/StaffInvitePage';
import LegalPage from './features/legal/LegalPage';
import { PublicWhenSignedOut } from './features/howItWorks/PublicWhenSignedOut';
import { startAppConfig } from './features/appconfig/store';
import { startInstall } from './features/install/store';
import { startContent } from './features/content/store';
import { ProfileDialog } from './features/profile/ProfileDialog';
import { AdminGate } from './features/admin/AdminGate';
import { AdminLayout } from './features/admin/AdminLayout';
import { AdminHome } from './features/admin/AdminHome';
import { LegacyTemplatesRedirect } from './features/templates/LegacyTemplatesRedirect';
import { TeamRoute } from './features/team/TeamRoute';
import { FeedbackRoute } from './features/feedback/FeedbackRoute';
import { TeamInviteAccept } from './features/team/invite/accept';
import { FollowBridge } from './features/share/FollowBridge';
import { PushBridge } from './features/push/PushBridge';

const Library = lazy(() => import('./features/cases/Library'));
const TemplatesTabPage = lazy(() => import('./features/cases/TemplatesTabPage'));
const Editor = lazy(() => import('./features/cases/editor/Editor'));
const SettingsPage = lazy(() => import('./features/settings/SettingsPage'));
const SyncDetailsPage = lazy(() => import('./features/sync/SyncDetailsPage'));
// The animated "How it works" story: its own chunk, only fetched when someone opens it.
const HowItWorksPage = lazy(() => import('./features/howItWorks/HowItWorksPage'));
// The public home page (`/` for a visitor who is signed out): its own chunk, so the signed-in app never downloads it.
const HomePage = lazy(() => import('./features/home/HomePage'));
// The page a share link opens (`/s/<id>#<key>`): public, outside the signed-in app; its own chunk, fetched only when a link is opened.
const SharePage = lazy(() => import('./features/share/SharePage'));
// The page a patient's link opens (`/p/<id>#<key>`): public, outside the signed-in app, with nothing around it; its own chunk.
const PatientViewPage = lazy(() => import('./features/patientPage/PatientViewPage'));
// A dentist's public portfolio (`/dr/<handle>`): public, outside the signed-in app, its own light chunk.
const PublicPortfolioPage = lazy(() => import('./features/portfolio/PublicPortfolioPage'));
// The dentist's own portfolio screen (inside the app).
const PortfolioScreen = lazy(() => import('./features/portfolio/PortfolioScreen'));
const FeedbackPage = lazy(() => import('./features/feedback/FeedbackPage'));
// Team cases (hidden behind the owner's `teams` switch, off by default): their own chunks, fetched only when one of these screens is opened.
const SharedWithMe = lazy(() => import('./features/team/SharedWithMe'));
const SharedCaseView = lazy(() => import('./features/team/SharedCaseView'));
// What a colleague without an account sees first (`/j/<invite>`): public, outside the signed-in app.
const TeaserPage = lazy(() => import('./features/team/TeaserPage'));
// The case inside another company's system (`/e/<link>#<key>.<token>`, the link for another app): public, outside the signed-in app, framed by a page on another site; its own chunk.
const AppLinkPage = lazy(() => import('./features/team/link/AppLinkPage'));
const SubscriptionPage = lazy(() => import('./features/subscription/SubscriptionPage'));
// "Check exports on this device" (Settings > Data): builds a made-up case in every format and tries the real save / share buttons.
const ExportCheckPage = lazy(() => import('./features/export/check/ExportCheckPage'));
// Where Google sends the dentist back after they connect their Drive (a full-page return, so it is a route of the signed-in app).
const OAuthDrivePage = lazy(() => import('./features/drive/OAuthDrivePage'));
const AdminOverview = lazy(() => import('./features/admin/pages/Overview'));
const AdminUsers = lazy(() => import('./features/admin/pages/Users'));
const AdminUserDetail = lazy(() => import('./features/admin/pages/UserDetail'));
const AdminRequests = lazy(() => import('./features/admin/pages/Requests'));
const AdminSubscriptions = lazy(() => import('./features/admin/pages/Subscriptions'));
const AdminPlans = lazy(() => import('./features/admin/pages/Plans'));
const AdminSupport = lazy(() => import('./features/admin/pages/Support'));
const AdminSettings = lazy(() => import('./features/admin/pages/Settings'));
const AdminTeam = lazy(() => import('./features/admin/pages/Team'));
const AdminAudit = lazy(() => import('./features/admin/pages/Audit'));
const AdminPortfolios = lazy(() => import('./features/admin/pages/Portfolios'));
const AdminUsage = lazy(() => import('./features/admin/pages/Usage'));
const AdminInsights = lazy(() => import('./features/admin/pages/Insights'));
const AdminMessaging = lazy(() => import('./features/admin/pages/Messaging'));
const AdminFinance = lazy(() => import('./features/admin/pages/Finance'));
const AdminMarketing = lazy(() => import('./features/admin/pages/Marketing'));
const AdminIssues = lazy(() => import('./features/admin/pages/Issues'));
const ContentLayout = lazy(() => import('./features/admin/content/ContentLayout'));
const ContentSpecialties = lazy(() => import('./features/admin/content/SpecialtiesPage'));
const ContentSpecialtyEditor = lazy(() => import('./features/admin/content/SpecialtyEditor'));
const ContentAccess = lazy(() => import('./features/admin/content/AccessMatrix'));
const ContentDefaults = lazy(() => import('./features/admin/content/ExportDefaults'));
const ContentToothChart = lazy(() => import('./features/admin/content/ToothOptionsTab'));
const ContentHistory = lazy(() => import('./features/admin/content/History'));
// A page that crashes shows the recovery screen inside the app (side menu stays) and recovers when the dentist goes elsewhere.
const page = (el: ReactNode) => (
  <PageBoundary>
    <Suspense fallback={<Loading />}>{el}</Suspense>
  </PageBoundary>
);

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
      <Outlet />
      <ProfileDialog />
      <NewCaseDialog />
      <QuotaDialog />
      <AddCasesHost />
      <CheckoutHost />
      <ConfirmHost />
      <ToastHost />
      <InterruptedNotice />
      <LightboxHost />
      <TeamInviteAccept />
      <FollowBridge />
      <PushBridge />
    </>
  );
}

/** Pages of the signed-in app that anyone may open without signing in (they then show on their own, outside the app). */
const PUBLIC_IN_APP = ['/how-it-works'];
/** The front page: a visitor who is signed out sees the public home page here (a dentist who is signed in lands in the app, as always). */
const PUBLIC_HOME = ['/'];

/** Wraps every route (signed in or public, and the recovery screen): tells the silent updater where the dentist is, and puts them back after an update reload. */
function AppFrame() {
  return (
    <>
      <RouteTracker />
      <Outlet />
      <ResumeAfterUpdate />
      <PhotoHealthBanner />
    </>
  );
}

const router = createBrowserRouter([
  {
    element: <AppFrame />,
    children: [
      {
        // Anything that goes wrong while drawing a route lands on the friendly recovery screen, never a dead page.
        errorElement: <RouteError />,
        children: routes(),
      },
    ],
  },
]);

function routes(): RouteObject[] {
  return [
  { path: '/login', element: <PublicOnly><LoginPage /></PublicOnly> },
  { path: '/register', element: <PublicOnly><RegisterPage /></PublicOnly> },
  { path: '/forgot-password', element: <PublicOnly><ForgotPage /></PublicOnly> },
  { path: '/reset-password', element: <ResetPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  // The link of "Change my email": opens for anyone who has it, signed in or not.
  { path: '/confirm-email', element: <ConfirmEmailPage /> },
  // The link at the bottom of marketing emails: public (no sign-in), outside the signed-in app like the other link pages.
  { path: '/unsubscribe', element: <UnsubscribePage /> },
  { path: '/staff-invite', element: <StaffInvitePage /> },
  { path: '/legal/:doc', element: <LegalPage /> },
  // A shared case: opens for anyone (a signed-in dentist sees the same page), with no side menu or sign-in around it.
  { path: '/s/:id', element: page(<SharePage />) },
  // A patient's own page (a living, encrypted link): opens for anyone who has the full link, with no sign-in and no app around it.
  { path: '/p/:id', element: page(<PatientViewPage />) },
  // A dentist's public portfolio: opens for anyone, with no sign-in and no app around it.
  { path: '/dr/:handle', element: page(<PublicPortfolioPage />) },
  // The readable address of a Pro share link: the same page as `/s/:id`, found by the dentist's portfolio address and the link's name.
  { path: '/dr/:handle/:slug', element: page(<SharePage />) },
  // A team invitation seen by someone with no account: a blurred preview and the sign-up buttons. Says "not available" while the team switch is off.
  { path: '/j/:inviteId', element: page(<TeaserPage />) },
  // The link for another app: opens for anyone with the link and its PIN, with no sign-in, no cookie and no database; meant to sit in a frame of another company's system.
  { path: '/e/:id', element: page(<AppLinkPage />) },
  {
    // "/how-it-works" is public too, like the pages above. It is one page that lives inside the signed-in app (side menu stays for a
    // dentist who is signed in, no remount of the app); a visitor who is signed out gets the same page full-screen instead of the login.
    element: (
      <PublicWhenSignedOut paths={PUBLIC_HOME} publicPage={page(<HomePage />)}>
        <PublicWhenSignedOut paths={PUBLIC_IN_APP} publicPage={page(<HowItWorksPage standalone />)}>
          <AuthGate>{(userId) => <Root key={userId} />}</AuthGate>
        </PublicWhenSignedOut>
      </PublicWhenSignedOut>
    ),
    children: [
      { path: '/oauth/drive', element: page(<OAuthDrivePage />) },
      { path: '/first-run', element: <FirstRun /> },
      // The dentist's app: side rail + pages.
      {
        element: (
          <Suspense fallback={<Loading />}>
            <AppShell />
          </Suspense>
        ),
        children: [
          { path: '/', element: <Dashboard /> },
          { path: '/cases', element: page(<Library />) },
          // "My templates" is the second tab of the Cases page (features/templates/links.ts: TEMPLATES_ROUTE); `templates` is never a case id.
          { path: '/cases/templates', element: page(<TemplatesTabPage />) },
          // Team cases (before `/cases/:id/:step?`, so `shared` is never taken for a case id). With the team switch off these go back to the case list.
          { path: '/cases/shared', element: <TeamRoute>{page(<SharedWithMe />)}</TeamRoute> },
          { path: '/cases/shared/:id', element: <TeamRoute>{page(<SharedCaseView />)}</TeamRoute> },
          { path: '/cases/:id/:step?', element: page(<Editor />) },
          // The old address (LEGACY_TEMPLATES_ROUTE) keeps working, query string included. It is more specific than `/settings/:tab?`, so it wins.
          { path: '/settings/templates', element: <LegacyTemplatesRedirect /> },
          // "Sync details" (opened from the sync panel) is more specific than `/settings/:tab?`, so it wins; `sync` is not a section of Settings.
          { path: '/settings/sync', element: page(<SyncDetailsPage />) },
          { path: '/settings/:tab?', element: page(<SettingsPage />) },
          { path: '/export-check', element: page(<ExportCheckPage />) },
          { path: '/subscription', element: page(<SubscriptionPage />) },
          { path: '/portfolio', element: page(<PortfolioScreen />) },
          // What the dentist's patients said about their visits (stars, words, early warnings), worked out on this device. Opened from Home's "Patient feedback" row, the menu and Settings -> Patient reminders; it is not there while the owner has the patient page off.
          { path: '/feedback', element: <FeedbackRoute>{page(<FeedbackPage />)}</FeedbackRoute> },
          { path: '/how-it-works', element: page(<HowItWorksPage />) },
        ],
      },
      // The Owner Console: its own layout (sidebar, top bar, search). Every page checks permissions again on the server.
      {
        path: '/admin',
        element: (
          <AdminOnly>
            <AdminGate>
              <AdminLayout />
            </AdminGate>
          </AdminOnly>
        ),
        children: [
          { index: true, element: <AdminHome>{page(<AdminOverview />)}</AdminHome> },
          { path: 'users', element: page(<AdminUsers />) },
          { path: 'users/:id', element: page(<AdminUserDetail />) },
          { path: 'requests', element: page(<AdminRequests />) },
          { path: 'subscriptions', element: page(<AdminSubscriptions />) },
          { path: 'plans', element: page(<AdminPlans />) },
          { path: 'support/:id?', element: page(<AdminSupport />) },
          {
            // The Content section: one layout (status header, problems) around its screens, so edits survive moving between them.
            path: 'content',
            element: page(<ContentLayout />),
            children: [
              { index: true, element: page(<ContentSpecialties />) },
              { path: 'specialties/:id', element: page(<ContentSpecialtyEditor />) },
              { path: 'access', element: page(<ContentAccess />) },
              { path: 'defaults', element: page(<ContentDefaults />) },
              { path: 'tooth-chart', element: page(<ContentToothChart />) },
              { path: 'history', element: page(<ContentHistory />) },
              { path: '*', element: <Navigate to="/admin/content" replace /> },
            ],
          },
          { path: 'settings/:group?', element: page(<AdminSettings />) },
          { path: 'team', element: page(<AdminTeam />) },
          { path: 'audit', element: page(<AdminAudit />) },
          { path: 'portfolios', element: page(<AdminPortfolios />) },
          { path: 'usage', element: page(<AdminUsage />) },
          { path: 'insights', element: page(<AdminInsights />) },
          { path: 'messaging', element: page(<AdminMessaging />) },
          { path: 'finance', element: page(<AdminFinance />) },
          { path: 'marketing', element: page(<AdminMarketing />) },
          { path: 'issues', element: page(<AdminIssues />) },
          { path: '*', element: <Navigate to="/admin" replace /> },
        ],
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
  ];
}

// On a test address nothing of the app starts: the move screen (app/moveToMain.ts) is all that runs there.
if (!movingAway) {
  // What the "Sync details" log needs to know from the very first moment (requests' timing, hidden time, the service worker): free watchers, no timers.
  startDiagnostics();

  // Keep the installed app current, at once: a newer build is switched on the moment the app opens (below, before anything is drawn) and the moment one is
  // published while it is open, even in the middle of work. What is only in memory is put away first. See app/appUpdate.ts.
  registerUpdateFlushes();
  startAppUpdate();
  // An old page after a deploy can find a part of the app gone from the server: it quietly gets the latest version instead of showing an error.
  startChunkRecovery();
  // The big, rarely used engines (PDF, PowerPoint, readers...) are not in the first download; one the dentist already used is refreshed quietly after an update.
  startHeavyWarm();
  // A row that scrolls sideways with its scroll bar hidden (the case photos at the top...) moves with a mouse wheel too.
  startWheelScrollX();

  // The ONE motion policy: writes <html data-motion> before the first screen is drawn (see features/motion).
  bindFramerMotion();
  initMotion();
  // Read the saved sign-in (offline-safe), then keep it fresh in the background.
  startKeyboardSafe();
  startNumberingChoice();
  startGlobalErrors();
  startSession();
  startSignOutReset();
  startAppConfig();
  // Catch the browser's "install this app" offer early, for the Install button in the side menu.
  startInstall();
  // The owner's published content, remembered from last time (works offline). It is downloaded after sign-in.
  startContent();
  // DEV ONLY: the local demo filler (window.__ccDemoFill / __ccDemoClear). A production build drops this line and never contains the file.
  if (import.meta.env.DEV) void import('./dev/demoData');

  // The first thing on opening: is a newer build live? If so the page is replaced right here by the new one (with the "Updating to the latest version…" screen)
  // and nothing below is drawn. Offline, slow (1.5 s at most) or already the newest: the app opens at once. See app/openUpdate.ts.
  void openUpdateCheck().then(() => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <ErrorBoundary>
          <RadixDirection>
            <RouterProvider router={router} />
          </RadixDirection>
        </ErrorBoundary>
      </StrictMode>,
    );
  });
}
