import type { ReactNode } from 'react';
import {
  Award,
  BedDouble,
  Compass,
  CreditCard,
  FileSearch,
  LogOut,
  Settings,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  canAccessAuditLogs,
  canAccessStaffManagement,
  canAccessSystemSettings,
  canManageOperations,
  getRoleLabel,
} from '../shared/rbac.ts';
import type { AppRoute, UserPublic } from '../shared/types.ts';

interface AdminHeaderProps {
  hotelName: string;
  user: UserPublic;
  onLogout: () => void;
}

export function AdminHeader({ hotelName, user, onLogout }: AdminHeaderProps) {
  return (
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate text-sm font-semibold tracking-tight text-[#1C1917]">
            {hotelName || 'Property Administration'}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden text-right sm:block">
            <div className="text-xs font-medium text-[#1C1917]">{user.fullName}</div>
            <div className="font-mono text-[10px] text-stone-500">{getRoleLabel(user.role)}</div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
          >
            <LogOut className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </header>
  );
}

interface AdminLayoutProps {
  currentUser: UserPublic;
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  title: string;
  subtitle: string;
  actions?: ReactNode;
  children: ReactNode;
}

export function AdminLayout({
  currentUser,
  currentRoute,
  onNavigate,
  title,
  subtitle,
  actions,
  children,
}: AdminLayoutProps) {
  const showSystem = canAccessSystemSettings(currentUser.role);
  const showAudit = canAccessAuditLogs(currentUser.role);
  const showOps = canManageOperations(currentUser.role);
  const showStaff = canAccessStaffManagement(currentUser.role);

  const navItems: Array<{
    route: AppRoute;
    label: string;
    icon: typeof Settings;
    visible: boolean;
  }> = [
    { route: '/admin/settings', label: 'System Settings', icon: Settings, visible: showSystem },
    {
      route: '/admin/settings/payments',
      label: 'Payment Gateways',
      icon: CreditCard,
      visible: showSystem,
    },
    { route: '/admin/rooms', label: 'Rooms & Bulk Import', icon: BedDouble, visible: showOps },
    { route: '/admin/pricing', label: 'Yield Pricing', icon: TrendingUp, visible: showOps },
    { route: '/admin/loyalty', label: 'Loyalty & Tiers', icon: Award, visible: showOps },
    { route: '/admin/activities', label: 'Activities Catalog', icon: Compass, visible: showOps },
    { route: '/admin/staff', label: 'Staff Directory', icon: Users, visible: showStaff },
    { route: '/admin/audit', label: 'Immutable Audit Log', icon: FileSearch, visible: showAudit },
  ];

  return (
    <div className="min-h-[calc(100vh-57px)] bg-[#F8FAFC] text-[#0F172A]">
      <div className="mx-auto flex max-w-7xl flex-col lg:flex-row">
        <aside className="border-b border-stone-200 bg-white px-4 py-4 lg:min-h-[calc(100vh-57px)] lg:w-64 lg:shrink-0 lg:border-r lg:border-b-0 lg:py-6">
          <div className="mb-4 border-b border-stone-200 pb-4 px-2">
            <div className="text-xs font-medium text-stone-500">Control Panel</div>
            <div className="mt-0.5 truncate text-sm font-semibold text-[#1C1917]">
              {currentUser.fullName}
            </div>
            <div className="mt-1 inline-flex items-center rounded border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-[11px] font-medium text-stone-700">
              {getRoleLabel(currentUser.role)}
            </div>
          </div>

          <nav aria-label="Admin Control Sections" className="flex gap-1 overflow-x-auto lg:flex-col">
            {navItems
              .filter((item) => item.visible)
              .map((item) => {
                const Icon = item.icon;
                const active = currentRoute === item.route;
                return (
                  <button
                    key={item.route}
                    type="button"
                    onClick={() => onNavigate(item.route)}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[#1C1917] text-white'
                        : 'text-stone-600 hover:bg-stone-100 hover:text-[#1C1917]'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 ${active ? 'text-stone-200' : 'text-stone-500'}`}
                      aria-hidden="true"
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
          </nav>
        </aside>

        <main className="flex-1 p-5 sm:p-8">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200 pb-5">
            <div>
              <div className="text-xs text-stone-500">{subtitle}</div>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#1C1917]">
                {title}
              </h1>
            </div>
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
          </div>
          <div className="mt-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
