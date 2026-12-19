/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
export type SettingsSubTab = {
  titleKey: string
  url: string
}

export type SettingsDomain = {
  id: string
  titleKey: string
  descriptionKey: string
  defaultUrl: string
  prefixes: string[]
  tabs: SettingsSubTab[]
}

/**
 * Unified 6-domain flat configuration for System Settings.
 * Separates User Attributes (new-user bonuses, referrals, rate & concurrency
 * defaults) into its own dedicated top-level domain alongside Site, Security,
 * Billing, Models, and Operations.
 */
export const SYSTEM_SETTINGS_DOMAINS: SettingsDomain[] = [
  {
    id: 'site',
    titleKey: 'Site & Announcements',
    descriptionKey:
      'Configure site branding, homepage style, API endpoints, public navigation, and unified platform announcements.',
    defaultUrl: '/system-settings/site/system-info',
    prefixes: ['/system-settings/site', '/system-settings/content'],
    tabs: [
      {
        titleKey: 'System Information',
        url: '/system-settings/site/system-info',
      },
      {
        titleKey: 'Announcements',
        url: '/system-settings/content/announcements',
      },
      {
        titleKey: 'API Endpoints',
        url: '/system-settings/content/api-info',
      },
      {
        titleKey: 'Header navigation',
        url: '/system-settings/site/header-navigation',
      },
      {
        titleKey: 'AI automatic translation',
        url: '/system-settings/site/ai-translation',
      },
    ],
  },
  {
    id: 'user-attributes',
    titleKey: 'User Attributes',
    descriptionKey:
      'Configure default new-user bonuses, referral rewards, default request rate limits (RPM), concurrency ceilings, and per-user token limits.',
    defaultUrl: '/system-settings/users/defaults',
    prefixes: ['/system-settings/users'],
    tabs: [
      {
        titleKey: 'User Attributes',
        url: '/system-settings/users/defaults',
      },
    ],
  },
  {
    id: 'access-security',
    titleKey: 'Auth & Security',
    descriptionKey:
      'Manage sign-in & registration, SMTP email & SMS verification, bot protection, moderation, SSRF, and IP rules.',
    defaultUrl: '/system-settings/auth/basic-auth',
    prefixes: ['/system-settings/auth', '/system-settings/security'],
    tabs: [
      {
        titleKey: 'Basic Authentication',
        url: '/system-settings/auth/basic-auth',
      },
      {
        titleKey: 'Bot Protection',
        url: '/system-settings/auth/bot-protection',
      },
      {
        titleKey: 'Sensitive Words',
        url: '/system-settings/security/sensitive-words',
      },
      {
        titleKey: 'SSRF Protection',
        url: '/system-settings/security/ssrf',
      },
      {
        titleKey: 'Client IP Blacklist',
        url: '/system-settings/security/client-ip-blacklist',
      },
    ],
  },
  {
    id: 'billing',
    titleKey: 'Billing & Payment',
    descriptionKey:
      'Control pre-consumption billing, currency display, and online payment gateways.',
    defaultUrl: '/system-settings/billing/quota',
    prefixes: ['/system-settings/billing'],
    tabs: [
      {
        titleKey: 'Pre-Consumption & Links',
        url: '/system-settings/billing/quota',
      },
      {
        titleKey: 'Currency & Display',
        url: '/system-settings/billing/currency',
      },
      {
        titleKey: 'Payment Gateway',
        url: '/system-settings/billing/payment',
      },
    ],
  },
  {
    id: 'models',
    titleKey: 'Models & Routing',
    descriptionKey:
      'Configure automatic failover retries, streaming keep-alive pings, auto-disable rules, and optional protocol compatibility.',
    defaultUrl: '/system-settings/models/routing-reliability',
    prefixes: ['/system-settings/models'],
    tabs: [
      {
        titleKey: 'Models & Routing',
        url: '/system-settings/models/routing-reliability',
      },
    ],
  },
  {
    id: 'operations',
    titleKey: 'Operations',
    descriptionKey:
      'Configure runtime behavior, alerts, log retention, disk cache, and version updates.',
    defaultUrl: '/system-settings/operations/behavior',
    prefixes: ['/system-settings/operations'],
    tabs: [
      {
        titleKey: 'System Behavior',
        url: '/system-settings/operations/behavior',
      },
      {
        titleKey: 'Monitoring & Alerts',
        url: '/system-settings/operations/alerts',
      },
      {
        titleKey: 'Log Maintenance',
        url: '/system-settings/operations/logs',
      },
      {
        titleKey: 'Performance',
        url: '/system-settings/operations/performance',
      },
      {
        titleKey: 'System maintenance',
        url: '/system-settings/operations/update-checker',
      },
    ],
  },
]

export function findSettingsDomainByPathname(
  pathname: string
): SettingsDomain | undefined {
  return SYSTEM_SETTINGS_DOMAINS.find((domain) =>
    domain.prefixes.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    )
  )
}
