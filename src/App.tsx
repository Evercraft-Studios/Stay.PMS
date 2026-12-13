import { useCallback, useEffect, useState } from 'react';
import { AdminHeader } from './components/AdminLayout.tsx';
import { EncryptionNoticeBanner } from './components/EncryptionNoticeBanner.tsx';
import { SiteFooter } from './components/SiteFooter.tsx';
import { api } from './lib/api.ts';
import { AdminActivitiesPage } from './pages/admin/AdminActivitiesPage.tsx';
import { AdminAuditPage } from './pages/admin/AdminAuditPage.tsx';
import { AdminLoyaltyPage } from './pages/admin/AdminLoyaltyPage.tsx';
import { AdminPricingPage } from './pages/admin/AdminPricingPage.tsx';
import { AdminRoomsPage } from './pages/admin/AdminRoomsPage.tsx';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage.tsx';
import { AdminStaffPage } from './pages/admin/AdminStaffPage.tsx';
import { AdminLoginPage } from './pages/AdminLoginPage.tsx';
import { BookRoomPage } from './pages/BookRoomPage.tsx';
import { DeskPage } from './pages/DeskPage.tsx';
import { GuestPortalPage } from './pages/GuestPortalPage.tsx';
import { HousekeepingPage } from './pages/HousekeepingPage.tsx';
import { LegalDocumentPage } from './pages/LegalDocumentPage.tsx';
import { LoyaltyPortalPage } from './pages/LoyaltyPortalPage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import {
  StaffChangePasswordGate,
  StaffHeader,
  StaffLoginGate,
} from './pages/StaffPortalPage.tsx';
import {
  canAccessAuditLogs,
  canAccessDesk,
  canAccessStaffManagement,
  canAccessSystemSettings,
  canManageOperations,
} from './shared/rbac.ts';
import {
  OnlinePaymentLimitScope,
  PaymentGatewayProvider,
  UserRole,
  type AppRoute,
  type AuthResponse,
  type GuestPortalBranding,
  type PublicLegalConfig,
  type SystemStatus,
  type UserPublic,
} from './shared/types.ts';

const UNCONFIGURED_BRANDING: GuestPortalBranding = {
  propertyConfigured: false,
  publicBookingEnabled: true,
  hotelName: '',
  hotelTagline: '',
  logoUrl: null,
  address: '',
  city: '',
  country: '',
  phone: '',
  contactEmail: '',
  currency: 'USD',
  checkInTime: '',
  checkOutTime: '',
  loyaltyEnabled: false,
  loyalty: {
    loyaltyEnabled: false,
    loyaltyPointsPerDollar: 10,
    loyaltyRedemptionCentsPerPoint: 1,
    tiers: [],
  },
  workosConfigured: false,
  paymentProvider: PaymentGatewayProvider.NONE,
  onlinePaymentLimitCents: 20000,
  onlinePaymentLimitScope: OnlinePaymentLimitScope.PER_TRANSACTION,
};

function parseRoute(pathname: string): AppRoute {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  switch (normalized) {
    case '/':
      return '/';
    case '/book':
      return '/book';
    case '/loyalty':
      return '/loyalty';
    case '/legal/terms':
      return '/legal/terms';
    case '/legal/privacy':
      return '/legal/privacy';
    case '/legal/cookies':
      return '/legal/cookies';
    case '/staff':
      return '/staff';
    case '/staff/housekeeping':
      return '/staff/housekeeping';
    case '/admin':
      return '/admin';
    case '/admin/settings':
      return '/admin/settings';
    case '/admin/settings/payments':
      return '/admin/settings/payments';
    case '/admin/rooms':
      return '/admin/rooms';
    case '/admin/pricing':
      return '/admin/pricing';
    case '/admin/loyalty':
      return '/admin/loyalty';
    case '/admin/activities':
      return '/admin/activities';
    case '/admin/staff':
      return '/admin/staff';
    case '/admin/audit':
      return '/admin/audit';
    case '/404':
    default:
      return '/404';
  }
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => parseRoute(window.location.pathname));
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserPublic | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [branding, setBranding] = useState<GuestPortalBranding>(UNCONFIGURED_BRANDING);
  const [legalConfig, setLegalConfig] = useState<PublicLegalConfig | null>(null);
  const [metadataLoaded, setMetadataLoaded] = useState(false);

  const refreshMetadata = useCallback(async () => {
    try {
      const [status, guestBranding, pubLegal] = await Promise.all([
        api.getSystemStatus(),
        api.getGuestBranding(),
        api.getPublicLegalConfig().catch(() => null),
      ]);
      setSystemStatus(status);
      setBranding(guestBranding);
      setLegalConfig(pubLegal);
    } catch {
      // Initial load failures surface on interactive calls
    } finally {
      setMetadataLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refreshMetadata();
  }, [refreshMetadata]);

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextRoute: AppRoute) => {
    if (window.location.pathname !== nextRoute) {
      window.history.pushState({}, '', nextRoute);
    }
    setRoute(nextRoute);
  }, []);

  const handleAdminAuthenticated = useCallback(
    async (auth: AuthResponse) => {
      setToken(auth.token);
      setUser(auth.user);
      await refreshMetadata();
      if (canAccessSystemSettings(auth.user.role)) {
        navigate('/admin/settings');
      } else if (canManageOperations(auth.user.role)) {
        navigate('/admin/rooms');
      } else {
        navigate('/admin');
      }
    },
    [navigate, refreshMetadata]
  );

  const handleStaffAuthenticated = useCallback(
    async (auth: AuthResponse) => {
      setToken(auth.token);
      setUser(auth.user);
      await refreshMetadata();
      if (auth.user.role === UserRole.HOUSEKEEPING) {
        navigate('/staff/housekeeping');
      } else {
        navigate('/staff');
      }
    },
    [navigate, refreshMetadata]
  );

  const handleLogout = useCallback(
    async (redirectRoute: AppRoute) => {
      if (token) {
        try {
          await api.logout(token);
        } catch {
          // Proceed clearing session memory
        }
      }
      setToken(null);
      setUser(null);
      navigate(redirectRoute);
    },
    [token, navigate]
  );

  // Route 1: Guest Stay Page (/)
  if (route === '/') {
    return (
      <GuestPortalPage
        branding={branding}
        brandingLoaded={metadataLoaded}
        legalConfig={legalConfig}
        onNavigate={navigate}
      />
    );
  }

  // Public Self-Service Room Booking (/book)
  if (route === '/book') {
    if (metadataLoaded && !branding.publicBookingEnabled) {
      return (
        <NotFoundPage
          branding={branding}
          legalConfig={legalConfig}
          onNavigate={navigate}
        />
      );
    }
    return (
      <BookRoomPage
        branding={branding}
        brandingLoaded={metadataLoaded}
        legalConfig={legalConfig}
        onNavigate={navigate}
      />
    );
  }

  // Route 2: Loyalty Members Page (/loyalty)
  if (route === '/loyalty') {
    return (
      <LoyaltyPortalPage
        branding={branding}
        brandingLoaded={metadataLoaded}
        legalConfig={legalConfig}
        onNavigate={navigate}
      />
    );
  }

  // Hosted Plain-Text Legal Document Pages (/legal/terms, /legal/privacy, /legal/cookies)
  if (route === '/legal/terms' || route === '/legal/privacy' || route === '/legal/cookies') {
    const slug =
      route === '/legal/terms' ? 'terms' : route === '/legal/privacy' ? 'privacy' : 'cookies';
    return (
      <LegalDocumentPage
        policyKey={slug}
        legalConfig={legalConfig}
        onNavigate={navigate}
      />
    );
  }

  // Custom 404 Page
  if (route === '/404') {
    return (
      <NotFoundPage
        branding={branding}
        legalConfig={legalConfig}
        onNavigate={navigate}
      />
    );
  }

  // Route 3: Staff Operations Page (/staff & /staff/housekeeping)
  if (route === '/staff' || route === '/staff/housekeeping') {
    if (!token || !user || !canAccessDesk(user.role)) {
      return (
        <div className="flex min-h-screen flex-col justify-between bg-[#F8FAFC] text-[#0F172A]">
          <div className="flex-1">
            <StaffLoginGate
              systemStatus={systemStatus}
              statusLoaded={metadataLoaded}
              onAuthenticated={(auth) => void handleStaffAuthenticated(auth)}
            />
          </div>
          <SiteFooter legalConfig={null} showCookieBanner={false} />
        </div>
      );
    }

    if (user.mustChangePassword) {
      return (
        <StaffChangePasswordGate
          token={token}
          user={user}
          onUpdated={(updatedUser) => setUser(updatedUser)}
          onLogout={() => void handleLogout('/staff')}
        />
      );
    }

    const staffRoute: AppRoute =
      user.role === UserRole.HOUSEKEEPING ? '/staff/housekeeping' : route;

    return (
      <div className="flex min-h-screen flex-col justify-between bg-[#F8FAFC] text-[#0F172A]">
        <div className="flex-1">
          <StaffHeader
            hotelName={branding.hotelName}
            currentRoute={staffRoute}
            user={user}
            onNavigate={navigate}
            onLogout={() => void handleLogout('/staff')}
          />
          {staffRoute === '/staff' ? (
            <DeskPage token={token} user={user} />
          ) : (
            <HousekeepingPage token={token} user={user} />
          )}
        </div>
        <SiteFooter legalConfig={null} showCookieBanner={false} />
      </div>
    );
  }

  // Route 4: Hidden Admin Page (/admin/*) — Local Master Admin / Admin auth
  if (!token || !user) {
    return (
      <div className="flex min-h-screen flex-col justify-between bg-[#F8FAFC] text-[#0F172A]">
        <div className="flex-1">
          <AdminLoginPage
            systemStatus={systemStatus}
            statusLoaded={metadataLoaded}
            onAuthenticated={(auth) => void handleAdminAuthenticated(auth)}
          />
        </div>
        <SiteFooter legalConfig={null} showCookieBanner={false} />
      </div>
    );
  }

  if (!canManageOperations(user.role)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4 text-[#0F172A]">
        <section className="w-full max-w-md rounded-lg border border-stone-200 bg-white p-7 text-center">
          <h1 className="text-lg font-semibold text-[#1C1917]">Administrator Access Required</h1>
          <p className="mt-2 text-xs text-stone-600">
            Your account does not have permission to access the administration control panel.
          </p>
          <button
            type="button"
            onClick={() => void handleLogout('/admin')}
            className="mt-5 cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800"
          >
            Sign Out
          </button>
        </section>
      </main>
    );
  }

  let adminRoute: AppRoute = route;
  if (adminRoute === '/admin') {
    adminRoute = canAccessSystemSettings(user.role) ? '/admin/settings' : '/admin/rooms';
  } else if (
    (adminRoute === '/admin/settings' || adminRoute === '/admin/settings/payments') &&
    !canAccessSystemSettings(user.role)
  ) {
    adminRoute = '/admin/rooms';
  } else if (adminRoute === '/admin/audit' && !canAccessAuditLogs(user.role)) {
    adminRoute = '/admin/rooms';
  } else if (adminRoute === '/admin/staff' && !canAccessStaffManagement(user.role)) {
    adminRoute = '/admin/rooms';
  }

  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#F8FAFC] text-[#0F172A]">
      <div className="flex-1">
        <AdminHeader
          hotelName={branding.hotelName}
          user={user}
          onLogout={() => void handleLogout('/admin')}
        />
        <EncryptionNoticeBanner systemStatus={systemStatus} />

        {(adminRoute === '/admin/settings' || adminRoute === '/admin/settings/payments') && (
          <AdminSettingsPage
            token={token}
            currentUser={user}
            currentRoute={adminRoute}
            onNavigate={navigate}
            onSettingsChanged={() => void refreshMetadata()}
          />
        )}

        {adminRoute === '/admin/rooms' && (
          <AdminRoomsPage
            token={token}
            currentUser={user}
            currentRoute={adminRoute}
            currency={branding.currency}
            onNavigate={navigate}
          />
        )}

        {adminRoute === '/admin/pricing' && (
          <AdminPricingPage
            token={token}
            currentUser={user}
            currentRoute={adminRoute}
            currency={branding.currency}
            onNavigate={navigate}
          />
        )}

        {adminRoute === '/admin/loyalty' && (
          <AdminLoyaltyPage
            token={token}
            currentUser={user}
            currentRoute={adminRoute}
            onNavigate={navigate}
            onSettingsChanged={() => void refreshMetadata()}
          />
        )}

        {adminRoute === '/admin/activities' && (
          <AdminActivitiesPage
            token={token}
            currentUser={user}
            currentRoute={adminRoute}
            currency={branding.currency}
            onNavigate={navigate}
          />
        )}

        {adminRoute === '/admin/staff' && (
          <AdminStaffPage
            token={token}
            currentUser={user}
            currentRoute={adminRoute}
            onNavigate={navigate}
          />
        )}

        {adminRoute === '/admin/audit' && (
          <AdminAuditPage
            token={token}
            currentUser={user}
            currentRoute={adminRoute}
            onNavigate={navigate}
          />
        )}
      </div>

      <SiteFooter legalConfig={null} showCookieBanner={false} />
    </div>
  );
}
