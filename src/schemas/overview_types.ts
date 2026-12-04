/**
 * Overview — the cross-org start view of the signed-in user (request schema + response data).
 *
 * Routes (controllers/overview_controller.ts):
 *   POST /v1/overview/get — every org's counts, realms and what needs the user
 *
 * BFF composition over Core: `/v1/orgs/get { mine }` → per org
 * `/internal/dashboard/summary` + `/internal/dashboard/realms`; the inbox summary.
 */

import { z } from 'zod';
import type { NotifInboxSummaryData } from './inbox_types.js';
import type { OrgStatus } from './orgs_types.js';

// ─── Inputs ─────────────────────────────────────────────────────────────────

/** POST /v1/overview/get */
export const OverviewGetInput = z.object({
    org_ids: z.array(z.string().uuid()).min(1).max(50).optional()
        .describe('Only these orgs (the caller must belong to them); all when omitted'),
    inbox_seen_ms: z.number().int().nonnegative().optional()
        .describe('When the user last opened the inbox (unix ms); drives the bell count'),
    realm_id: z.string().min(1).max(200).optional()
        .describe('Only this realm in the counts and runs (the realms and orgs listed stay all of them)'),
}).strict();
export type OverviewGetInput = z.infer<typeof OverviewGetInput>;

// ─── Response data ──────────────────────────────────────────────────────────

/** The dashboard's counts (PLAN-dashboard.md): live runs, and runs that ended in the last 24 hours by outcome. */
export interface OverviewCountsData {
    running: number;
    ended_24h: number;
    completed_24h: number;
    failed_24h: number;
    cancelled_24h: number;
}

/** One realm on an org card. */
export interface OverviewRealmData {
    id: string;
    slug: string;
    name: string;
    org_id: string;
    org_slug: string;
    last_activity_at: number | null;
    daemons: { online: number; stale: number; offline: number; total: number };
    active_runs: number;
    awaiting_input: number;
    /** What the caller may do here: view < operate (run, install) < admin. null when Core is too old to say. */
    level: 'view' | 'operate' | 'admin' | null;
}

/** One org card (`status: 'error'` when its rollups failed). */
export interface OverviewOrgData {
    id: string;
    slug: string;
    display_name: string;
    /** Caller's role in this org (owner / admin / operator / member / custom). */
    role: string;
    /** Caller's effective org permissions (owners hold all). null when Core is too old to say. */
    permissions: string[] | null;
    /** The org's lifecycle state (`waiting_for_owner` until its owner accepts). */
    org_status: OrgStatus;
    /** `error` when this org's rollups could not be loaded; the rest of the overview still renders. */
    status: 'ok' | 'error';
    error: string | null;
    counts: OverviewCountsData;
    realms: OverviewRealmData[];
}

/** One row of the dashboard's runs table, with link targets. */
export interface OverviewRunData {
    run_id: string;
    title: string;
    org_id: string;
    org_slug: string;
    realm_id: string | null;
    realm_slug: string | null;
    team: string | null;
    /** running / waiting (live), completed / failed / cancelled (ended). */
    status: 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
    /** Where a live run is, or where a failed or cancelled one stopped. */
    phase: string | null;
    started_at: number | null;
    ended_at: number | null;
}

/** `overview/get` — orgs and realms, the dashboard's counts and runs, and the bell summary. */
export interface OverviewData {
    orgs: OverviewOrgData[];
    totals: OverviewCountsData & { orgs: number; realms: number };
    /** Merged across orgs: live runs first (newest started), then runs that ended in 24 hours (newest ended); at most 100. */
    runs: OverviewRunData[];
    /** How many runs there are in all, when more than `runs` holds. */
    runs_total: number;
    /** True when at least one org failed to load. */
    partial: boolean;
    /** Bell: newest in-app notifications across the same orgs. */
    inbox: NotifInboxSummaryData;
}
