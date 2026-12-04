import type { UserRole } from '../types';

export type GreetingPeriod = 'morning' | 'afternoon' | 'evening' | 'night';

export interface TimeBasedGreeting {
  period: GreetingPeriod;
  greeting: string;
  subtitle: string;
}

export interface CashierGreetingModel {
  period: GreetingPeriod;
  greetingPrefix: string;
  displayName: string;
  fullGreeting: string;
  subtitle: string;
  metaText: string;
  welcomeToastTitle: string;
  welcomeToastSubtitle: string;
}

const ROLE_DISPLAY_LABELS: Record<UserRole, string> = {
  owner: 'Owner',
  manager: 'Manager',
  head_barista: 'Head Barista',
  cashier: 'Kasir',
};

/**
 * Normalizes the logged-in user's name for warm, accurate greetings.
 * Preserves the exact registered display name (trimmed) so every account
 * (e.g. "Dimas Pratama", "Owner BrewFlow", "Kasir 1") is greeted accurately.
 */
export function getGreetingDisplayName(
  fullName?: string | null,
  username?: string | null,
  fallback = 'Rekan'
): string {
  const cleanedFullName = (fullName ?? '').replace(/\s+/g, ' ').trim();
  if (cleanedFullName.length > 0) {
    return cleanedFullName;
  }

  const cleanedUsername = (username ?? '').replace(/\s+/g, ' ').trim();
  if (cleanedUsername.length > 0) {
    return cleanedUsername;
  }

  return fallback;
}

/**
 * Returns a natural Indonesian time-of-day greeting and warm operational subtitle.
 * - 04:00–10:59: Selamat pagi
 * - 11:00–14:59: Selamat siang
 * - 15:00–17:59: Selamat sore
 * - 18:00–03:59: Selamat malam
 */
export function getTimeBasedGreeting(date: Date = new Date()): TimeBasedGreeting {
  const hour = date.getHours();

  if (hour >= 4 && hour < 11) {
    return {
      period: 'morning',
      greeting: 'Selamat pagi',
      subtitle: 'Semoga shift pagi ini berjalan lancar dan hangat',
    };
  }

  if (hour >= 11 && hour < 15) {
    return {
      period: 'afternoon',
      greeting: 'Selamat siang',
      subtitle: 'Semangat melayani pesanan pelanggan hari ini',
    };
  }

  if (hour >= 15 && hour < 18) {
    return {
      period: 'evening',
      greeting: 'Selamat sore',
      subtitle: 'Tetap jaga ritme layanan di jam sore ini',
    };
  }

  return {
    period: 'night',
    greeting: 'Selamat malam',
    subtitle: 'Terima kasih sudah menemani pelanggan hingga malam',
  };
}

/**
 * Builds the complete greeting model displayed on the POS / Kasir workspace
 * and the non-blocking post-login welcome handoff.
 */
export function buildCashierGreeting(params: {
  fullName?: string | null;
  username?: string | null;
  role?: UserRole | null;
  shift?: string | null;
  shopName?: string | null;
  date?: Date;
}): CashierGreetingModel {
  const timeInfo = getTimeBasedGreeting(params.date ?? new Date());
  const displayName = getGreetingDisplayName(params.fullName, params.username);
  const fullGreeting = `${timeInfo.greeting}, ${displayName}`;

  const metaParts: string[] = [];
  if (params.role && ROLE_DISPLAY_LABELS[params.role]) {
    metaParts.push(ROLE_DISPLAY_LABELS[params.role]);
  }

  const cleanedShift = (params.shift ?? '').replace(/\s+/g, ' ').trim();
  if (cleanedShift.length > 0) {
    metaParts.push(cleanedShift);
  } else {
    const cleanedShop = (params.shopName ?? '').replace(/\s+/g, ' ').trim();
    if (cleanedShop.length > 0) {
      metaParts.push(cleanedShop);
    }
  }

  return {
    period: timeInfo.period,
    greetingPrefix: `${timeInfo.greeting},`,
    displayName,
    fullGreeting,
    subtitle: timeInfo.subtitle,
    metaText: metaParts.join(' · '),
    welcomeToastTitle: fullGreeting,
    welcomeToastSubtitle:
      metaParts.length > 0
        ? `Selamat bertugas · ${metaParts.join(' · ')}`
        : 'Selamat bertugas hari ini.',
  };
}

/**
 * Formats a concise Indonesian date + 24h clock label for the cashier workspace.
 */
export function formatCashierClock(date: Date = new Date()): string {
  try {
    const datePart = new Intl.DateTimeFormat('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
    }).format(date);
    const timePart = new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
    return `${datePart} · ${timePart}`;
  } catch {
    return '';
  }
}
