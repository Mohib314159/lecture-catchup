/**
 * Hooks into modules other agents own. They are resolved at build time so the shell compiles and
 * works whether or not they exist yet:
 *  - state/inbox.ts            exports useInboxCount(): number
 *  - components/status/SyncStatusPill.tsx   exports SyncStatusPill (or default): a Moodle/Echo360 sign-in pill
 */
import type { ComponentType } from 'react';

const inboxMods = import.meta.glob('../../state/inbox.ts', { eager: true }) as Record<string, { useInboxCount?: () => number }>;
const pillMods = import.meta.glob('../status/SyncStatusPill.tsx', { eager: true }) as Record<
  string,
  { SyncStatusPill?: ComponentType<{ compact?: boolean }>; default?: ComponentType<{ compact?: boolean }> }
>;

const noCount = () => 0;
/** Number shown as a badge on the Inbox nav entry (0 hides it). */
export const useInboxBadge: () => number = Object.values(inboxMods)[0]?.useInboxCount ?? noCount;

const pill = Object.values(pillMods)[0];
/** Moodle / Echo360 sign-in status, or null if that component is not in the build. */
export const SyncStatusPillSlot: ComponentType<{ compact?: boolean }> | null = pill?.SyncStatusPill ?? pill?.default ?? null;
