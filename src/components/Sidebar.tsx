import React from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  BookOpen,
  GitFork,
  Inbox,
  MessageSquare,
  Moon,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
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

interface SidebarProps {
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
  config: GatewayConfig;
  onOpenSettings: () => void;
  openTicketCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{ id: NavSection; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'gateway', icon: Activity },
  { id: 'helpdesk', icon: Inbox },
  { id: 'knowledge', icon: BookOpen },
  { id: 'widget', icon: MessageSquare },
  { id: 'architecture', icon: GitFork },
];

export function Sidebar({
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
  onCloseMobile,
}: SidebarProps) {
  const activeTenant = tenants.find((item) => item.id === activeTenantId) ?? tenants[0];

  const content = (
    <div className="flex h-full flex-col bg-white dark:bg-obsidian-900 border-r border-neutral-200 dark:border-neutral-800/90">
      {/* Brand row — single line wordmark */}
      <div className="flex h-14 items-center justify-between px-4 border-b border-neutral-200 dark:border-neutral-800/90 shrink-0">
        <div className="flex items-center gap-2.5 text-neutral-950 dark:text-neutral-100">
          <BrandMark className="w-5 h-5 text-copper-600 dark:text-copper-400 shrink-0" />
          <span className="text-[15px] font-semibold tracking-tight whitespace-nowrap">
            Switchyard
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label={t.common.close}
          className="lg:hidden p-1.5 rounded-md text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tenant & RBAC selectors */}
      <div className="px-3.5 py-3.5 space-y-3 border-b border-neutral-200 dark:border-neutral-800/80">
        <div className="space-y-1">
          <label
            htmlFor="tenant-select"
            className="block text-[11px] font-medium text-neutral-500 dark:text-neutral-400"
          >
            {t.sidebar.tenant}
          </label>
          <select
            id="tenant-select"
            value={activeTenantId}
            onChange={(e) => onSelectTenant(e.target.value)}
            className="w-full h-9 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 text-xs font-medium text-neutral-900 transition-colors hover:border-neutral-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 dark:border-neutral-700/80 dark:bg-obsidian-850 dark:text-neutral-100 dark:hover:border-neutral-600"
          >
            {tenants.map((tenant) => (
              <option key={tenant.id} value={tenant.id}>
                {tenant.name}
              </option>
            ))}
          </select>
          {activeTenant && (
            <p className="text-[11px] text-neutral-500 dark:text-neutral-500 font-mono truncate">
              {activeTenant.region} · {activeTenant.rpmLimit} RPM
            </p>
          )}
        </div>

        <div className="space-y-1">
          <span className="block text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {t.sidebar.role}
          </span>
          <div className="grid grid-cols-3 gap-0.5 rounded-md bg-neutral-100 p-0.5 dark:bg-obsidian-850">
            {(['owner', 'operator', 'viewer'] as UserRole[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => onSelectRole(r)}
                className={`relative px-1.5 py-1.5 text-[11px] font-medium rounded-[5px] transition-colors whitespace-nowrap truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 ${
                  role === r
                    ? 'text-neutral-950 dark:text-neutral-100'
                    : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
                }`}
              >
                {role === r && (
                  <motion.span
                    layoutId="role-active-bg"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-[5px] bg-white shadow-xs dark:bg-obsidian-800 border border-neutral-200/70 dark:border-neutral-700/70"
                  />
                )}
                <span className="relative z-10">{t.sidebar.roles[r]}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Primary navigation */}
      <nav className="flex-1 px-2.5 py-3 space-y-0.5 overflow-y-auto" aria-label="Primary">
        {NAV_ITEMS.map(({ id, icon: Icon }) => {
          const active = activeNav === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                onSelectNav(id);
                onCloseMobile();
              }}
              aria-current={active ? 'page' : undefined}
              className={`relative flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-[13px] font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 ${
                active
                  ? 'text-neutral-950 dark:text-neutral-50'
                  : 'text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100/70 dark:text-neutral-400 dark:hover:text-neutral-100 dark:hover:bg-obsidian-850/70'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="sidebar-active-pill"
                  transition={{ type: 'spring', stiffness: 450, damping: 36 }}
                  className="absolute inset-0 rounded-md bg-neutral-100 dark:bg-obsidian-800 border border-neutral-200/80 dark:border-neutral-700/70"
                />
              )}
              <span className="relative z-10 flex items-center gap-2.5">
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-copper-600 dark:text-copper-400' : ''}`} />
                {t.nav[id]}
              </span>
              {id === 'helpdesk' && openTicketCount > 0 && (
                <span className="relative z-10 font-mono text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400">
                  {openTicketCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom controls: Gateway settings, Language, Theme */}
      <div className="p-3 space-y-2 border-t border-neutral-200 dark:border-neutral-800/90 shrink-0">
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex w-full items-center justify-between rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-300 hover:text-neutral-950 dark:border-neutral-800 dark:bg-obsidian-850 dark:text-neutral-300 dark:hover:border-neutral-700 dark:hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60"
        >
          <span className="flex items-center gap-2 whitespace-nowrap">
            <SlidersHorizontal className="w-3.5 h-3.5 text-copper-600 dark:text-copper-400" />
            {t.sidebar.settings}
          </span>
          <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
            {config.mode === 'mock' ? 'Mock' : 'Live'}
          </span>
        </button>

        <div className="flex items-center gap-2">
          {/* Language toggle */}
          <div className="flex flex-1 rounded-md bg-neutral-100 p-0.5 dark:bg-obsidian-850">
            {(['ru', 'en'] as Language[]).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => onSelectLanguage(lang)}
                className={`relative flex-1 py-1.5 text-[11px] font-semibold uppercase tracking-wide rounded-[5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60 ${
                  language === lang
                    ? 'text-neutral-950 dark:text-neutral-100'
                    : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
                }`}
              >
                {language === lang && (
                  <motion.span
                    layoutId="lang-active-bg"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-[5px] bg-white shadow-xs dark:bg-obsidian-800"
                  />
                )}
                <span className="relative z-10">{lang}</span>
              </button>
            ))}
          </div>

          {/* Theme toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? t.sidebar.themeLight : t.sidebar.themeDark}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 text-neutral-600 transition-colors hover:border-neutral-300 hover:text-neutral-950 dark:border-neutral-800 dark:bg-obsidian-850 dark:text-neutral-300 dark:hover:border-neutral-700 dark:hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper-500/60"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside className="hidden lg:block w-[248px] shrink-0 h-screen sticky top-0">
        {content}
      </aside>

      {/* Mobile slide-over */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <motion.aside
            initial={{ x: -260 }}
            animate={{ x: 0 }}
            exit={{ x: -260 }}
            transition={{ type: 'spring', stiffness: 420, damping: 38 }}
            className="relative z-10 w-[260px] h-full max-w-[85vw]"
          >
            {content}
          </motion.aside>
        </div>
      )}
    </>
  );
}
