import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, Moon, SlidersHorizontal, Sun, X } from 'lucide-react';
import type {
  GatewayConfig,
  Language,
  NavSection,
  Tenant,
  Theme,
  UserRole,
} from '../lib/types';
import type { Translations } from '../lib/i18n';
import { BrandMark } from './Primitives';

interface WorkbenchChromeProps {
  t: Translations;
  activeNav: NavSection;
  onSelectNav: (section: NavSection) => void;
  tenants: Tenant[];
  activeTenantId: string;
  onSelectTenant: (id: string) => void;
  role: UserRole;
  onSelectRole: (role: UserRole) => void;
  language: Language;
  onSelectLanguage: (lang: Language) => void;
  theme: Theme;
  onToggleTheme: () => void;
  config?: GatewayConfig;
  onOpenSettings: () => void;
  openTicketCount: number;
  mobileOpen: boolean;
  onOpenMobile: () => void;
  onCloseMobile: () => void;
}

const NAV_ORDER: NavSection[] = ['gateway', 'helpdesk', 'knowledge', 'widget', 'architecture'];

export function WorkbenchChrome({
  t,
  activeNav,
  onSelectNav,
  tenants,
  activeTenantId,
  onSelectTenant,
  role,
  onSelectRole,
  language,
  onSelectLanguage,
  theme,
  onToggleTheme,
  config,
  onOpenSettings,
  openTicketCount,
  mobileOpen,
  onOpenMobile,
  onCloseMobile,
}: WorkbenchChromeProps) {
  const activeTenant = tenants.find((item) => item.id === activeTenantId) ?? tenants[0];

  return (
    <>
      {/* Zone 1 / 2 / 3 strictly conforming Top Bar */}
      <header className="sticky top-0 z-30 border-b border-paper-300 bg-paper-100/95 backdrop-blur-md dark:border-obsidian-700/90 dark:bg-obsidian-950/95">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 sm:gap-6 lg:gap-8 px-4 sm:px-6 lg:px-10">
          {/* Zone 1: Brand wordmark only */}
          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0 min-w-0">
            <button
              type="button"
              onClick={onOpenMobile}
              aria-label={language === 'ru' ? 'Открыть навигацию' : 'Open navigation'}
              className="lg:hidden flex h-9 w-9 -ml-2 items-center justify-center rounded-[2px] text-neutral-800 hover:bg-paper-200 dark:text-neutral-200 dark:hover:bg-obsidian-800 shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onSelectNav('gateway')}
              className="flex items-center gap-2 text-neutral-950 dark:text-neutral-50 whitespace-nowrap shrink-0"
            >
              <BrandMark className="w-5 h-5 text-copper-600 dark:text-copper-400 shrink-0" />
              <span className="font-display text-[18px] font-bold tracking-[-0.025em]">
                Switchyard
              </span>
            </button>
          </div>

          {/* Zone 2: Clean typographic navigation links with flush architectural underline */}
          <nav
            className="hidden lg:flex h-full items-stretch gap-7"
            aria-label="Primary"
          >
            {NAV_ORDER.map((id) => {
              const active = activeNav === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectNav(id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex items-center gap-1.5 text-[15px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-neutral-950 dark:text-white'
                      : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-neutral-100'
                  }`}
                >
                  <span>{t.nav[id]}</span>
                  {id === 'helpdesk' && openTicketCount > 0 && (
                    <span className="font-mono text-xs tabular-nums text-copper-700 dark:text-copper-400 -mt-2">
                      {openTicketCount}
                    </span>
                  )}
                  {active && (
                    <motion.span
                      layoutId="top-nav-underline"
                      transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                      className="absolute inset-x-0 bottom-[-1px] h-[2px] bg-copper-600 dark:bg-copper-400"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary workspace action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex h-9 items-center gap-2 rounded-[2px] border border-paper-300 bg-paper-50 px-3 sm:px-3.5 text-[13px] sm:text-sm font-medium text-neutral-900 transition-colors hover:border-neutral-900 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-neutral-100 dark:hover:border-neutral-400 whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-4 h-4 text-copper-600 dark:text-copper-400 shrink-0" />
              <span>{t.sidebar.settings}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Non-sticky Workspace Dispatch Context Strip (keeps mobile sticky height <= 7%) */}
      {tenants.length > 0 && (
        <div className="border-b border-paper-300 bg-paper-50/75 dark:border-obsidian-700/80 dark:bg-obsidian-900/60">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-6 gap-y-2.5 px-4 py-3 sm:px-6 lg:px-10">
            {/* Left: Tenant & RBAC Context */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <label
                  htmlFor="tenant-select"
                  className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 whitespace-nowrap"
                >
                  {t.sidebar.tenant}
                </label>
                <select
                  id="tenant-select"
                  value={activeTenantId}
                  onChange={(e) => onSelectTenant(e.target.value)}
                  className="h-9 rounded-[2px] border border-paper-300 bg-white px-2.5 text-sm font-medium text-neutral-950 transition-colors hover:border-neutral-500 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-100 dark:hover:border-neutral-500"
                >
                  {tenants.map((tenant) => (
                    <option key={tenant.id} value={tenant.id}>
                      {tenant.name}
                    </option>
                  ))}
                </select>
                {activeTenant && (
                  <span className="hidden sm:inline font-mono text-[13px] tabular-nums text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                    {activeTenant.region} · {activeTenant.rpmLimit} RPM
                  </span>
                )}
              </div>

              <span className="hidden md:inline-block h-4 w-px bg-paper-300 dark:bg-obsidian-700" aria-hidden="true" />

              {/* Role selector */}
              <div
                role="radiogroup"
                aria-label={t.sidebar.role}
                className="flex flex-wrap items-center gap-2.5"
              >
                <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                  {t.sidebar.role}
                </span>
                <div className="flex items-center gap-1">
                  {(['owner', 'operator', 'viewer'] as UserRole[]).map((r) => {
                    const active = role === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => onSelectRole(r)}
                        className={`relative px-2.5 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap rounded-[2px] ${
                          active
                            ? 'bg-neutral-900 text-white dark:bg-paper-100 dark:text-neutral-950'
                            : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-neutral-100'
                        }`}
                      >
                        {t.sidebar.roles[r]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right: Route summary + Language + Theme */}
            <div className="flex items-center gap-4 ml-auto">
              {config && (
                <div className="hidden md:flex items-center gap-2 font-mono text-[13px] text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                  <span>{config.primaryProvider} → {config.fallbackProvider}</span>
                  <span aria-hidden="true">·</span>
                  <span className={config.mode === 'live' ? 'text-emerald-700 dark:text-emerald-400 font-medium' : ''}>
                    {config.mode === 'mock' ? t.sidebar.modeMock : t.sidebar.modeLive}
                  </span>
                </div>
              )}

              <div className="flex items-center border border-paper-300 dark:border-obsidian-700 rounded-[2px] overflow-hidden">
                {(['ru', 'en'] as Language[]).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => onSelectLanguage(lang)}
                    aria-pressed={language === lang}
                    className={`px-2.5 py-1.5 font-mono text-xs font-semibold uppercase transition-colors ${
                      language === lang
                        ? 'bg-neutral-900 text-white dark:bg-paper-100 dark:text-neutral-950'
                        : 'bg-transparent text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-neutral-100'
                    }`}
                  >
                    {lang}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? t.sidebar.themeLight : t.sidebar.themeDark}
                title={theme === 'dark' ? t.sidebar.themeLight : t.sidebar.themeDark}
                className="flex h-9 w-9 items-center justify-center rounded-[2px] border border-paper-300 bg-white text-neutral-800 transition-colors hover:border-neutral-900 dark:border-obsidian-700 dark:bg-obsidian-950 dark:text-neutral-200 dark:hover:border-neutral-400"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Navigation Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Navigation">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={onCloseMobile}
              className="fixed inset-0 bg-black/55 backdrop-blur-[1px]"
            />
            <motion.aside
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              className="relative z-10 flex h-full w-[280px] max-w-[85vw] flex-col border-r border-paper-300 bg-paper-50 dark:border-obsidian-700 dark:bg-obsidian-900"
            >
              <div className="flex h-14 items-center justify-between border-b border-paper-300 px-4 dark:border-obsidian-700">
                <div className="flex items-center gap-2.5 text-neutral-950 dark:text-neutral-50">
                  <BrandMark className="w-5 h-5 text-copper-600 dark:text-copper-400" />
                  <span className="font-display text-base font-bold tracking-tight">Switchyard</span>
                </div>
                <button
                  type="button"
                  onClick={onCloseMobile}
                  aria-label={t.common.close}
                  className="flex h-9 w-9 items-center justify-center rounded-[2px] text-neutral-600 hover:bg-paper-200 dark:text-neutral-400 dark:hover:bg-obsidian-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <nav className="flex-1 divide-y divide-paper-200 dark:divide-obsidian-800">
                {NAV_ORDER.map((id, idx) => {
                  const active = activeNav === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        onSelectNav(id);
                        onCloseMobile();
                      }}
                      className={`flex w-full items-center justify-between px-4 py-4 text-left text-[15px] font-medium transition-colors ${
                        active
                          ? 'bg-paper-200/70 text-neutral-950 dark:bg-obsidian-800 dark:text-white'
                          : 'text-neutral-700 hover:bg-paper-100 dark:text-neutral-300 dark:hover:bg-obsidian-850'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <span className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
                          0{idx + 1}
                        </span>
                        <span>{t.nav[id]}</span>
                      </span>
                      {id === 'helpdesk' && openTicketCount > 0 && (
                        <span className="font-mono text-xs tabular-nums text-copper-700 dark:text-copper-400">
                          {openTicketCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
