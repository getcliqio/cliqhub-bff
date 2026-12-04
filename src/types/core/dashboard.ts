/**
 * Dashboard rollups — `/internal/dashboard/summary` and `/internal/dashboard/realms` (flat bodies).
 * Only the fields the BFF overview composes are typed; Core sends more.
 */


/** A run's status on the dashboard. */
export type DashboardRunStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';

/** One run in the summary's table: live, or ended in the last 24 hours. */
export interface DashboardRunVO {
    run_id: string;
    run_name?: string | null;
    status: DashboardRunStatus;
    team_id?: string | null;
    team_label?: string | null;
    realm_id?: string | null;
    realm_slug?: string | null;
    /** Where a live run is, or where a failed or cancelled one stopped. */
    phase?: string | null;
    started_at?: number | null;
    /** null while live. */
    ended_at?: number | null;
}

/** `dashboard/summary` — what is running and what ended in the last 24 hours (PLAN-dashboard.md). */
export interface DashboardSummaryVO {
    running?: number;
    runs_24h?: { total?: number; completed?: number; failed?: number; cancelled?: number };
    /** Live runs first, then by end time, newest first; at most 100. */
    runs?: DashboardRunVO[];
    /** How many runs there are in all (live and ended in 24 hours). */
    runs_total?: number;
}

/** Per-realm rollup in `dashboard/realms`. */
export interface DashboardRealmVO {
    id: string;
    slug: string;
    org_slug?: string | null;
    name: string;
    last_activity_at?: number | null;
    daemons?: { online?: number; stale?: number; offline?: number; total?: number };
    runs?: { active?: number; awaiting_input?: number };
    recent_notifications?: number;
    /** The caller's level in this realm (Core API 6+). */
    level?: 'view' | 'operate' | 'admin';
}

/** `dashboard/realms` — every realm of the org with its rollup. */
export interface DashboardRealmsVO {
    realms?: DashboardRealmVO[];
}

/** Body of both dashboard reads — the rollups are org-scoped. */
export interface DashboardOrgInput {
    org_id: string;
}

/** Body of `dashboard/summary`: an org, and optionally one realm of it. */
export interface DashboardSummaryInput extends DashboardOrgInput {
    realm_id?: string;
}
