/** Overview — Core org list + dashboard rollups → overview data (cards, counts, items). */

import type { OrgListItemVO } from '../types/core/orgs.js';
import type { DashboardRealmVO, DashboardRealmsVO, DashboardSummaryVO, DashboardRunVO } from '../types/core/dashboard.js';
import type { OverviewCountsData, OverviewRealmData, OverviewOrgData, OverviewRunData } from '../schemas/overview_types.js';

/** A finite number, or 0. */
const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** All-zero counts (an org that failed to load, the base for sums). */
export function empty_overview_counts(): OverviewCountsData {
    return { running: 0, ended_24h: 0, completed_24h: 0, failed_24h: 0, cancelled_24h: 0 };
}

/** Field-wise sum of org counts (the overview totals). */
export function sum_overview_counts(list: OverviewCountsData[]): OverviewCountsData {
    const out = empty_overview_counts();
    for (const c of list) {
        for (const k of Object.keys(out) as Array<keyof OverviewCountsData>) out[k] += c[k];
    }
    return out;
}

/** Dashboard realm rollup → realm card. What's waiting on a person is in getHugs. */
export function to_overview_realm_data(org: OrgListItemVO, vo: DashboardRealmVO): OverviewRealmData {
    const awaiting = n(vo.runs?.awaiting_input);
    return {
        id: vo.id,
        slug: vo.slug,
        name: vo.name || vo.slug,
        org_id: org.id,
        org_slug: vo.org_slug || org.slug,
        last_activity_at: typeof vo.last_activity_at === 'number' ? vo.last_activity_at : null,
        daemons: { online: n(vo.daemons?.online), stale: n(vo.daemons?.stale), offline: n(vo.daemons?.offline), total: n(vo.daemons?.total) },
        active_runs: n(vo.runs?.active),
        awaiting_input: awaiting,
        level: vo.level ?? null,
    };
}

/** An org's realms, and its dashboard counts from the summary. */
export function to_overview_org_data(org: OrgListItemVO, summary: DashboardSummaryVO, realms_vo: DashboardRealmsVO): OverviewOrgData {
    const realms = (realms_vo.realms ?? []).map((r) => to_overview_realm_data(org, r));
    const d = summary.runs_24h ?? {};
    return {
        id: org.id,
        slug: org.slug,
        display_name: org.display_name || org.slug,
        role: org.role,
        permissions: org.permissions ?? null,
        org_status: org.status,
        status: 'ok',
        error: null,
        counts: {
            running: n(summary.running),
            ended_24h: n(d.total),
            completed_24h: n(d.completed),
            failed_24h: n(d.failed),
            cancelled_24h: n(d.cancelled),
        },
        realms: [...realms].sort((a, b) => (b.last_activity_at ?? 0) - (a.last_activity_at ?? 0)),
    };
}

/** Org card for an org whose dashboard failed: `status: 'error'`, zero counts, no realms. */
export function to_overview_error_org_data(org: OrgListItemVO, message: string): OverviewOrgData {
    return {
        id: org.id,
        slug: org.slug,
        display_name: org.display_name || org.slug,
        role: org.role,
        permissions: org.permissions ?? null,
        org_status: org.status,
        status: 'error',
        error: message,
        counts: empty_overview_counts(),
        realms: [],
    };
}

/** The summary's runs → rows of the dashboard's table, with the org they belong to. */
export function to_overview_runs(org: OrgListItemVO, runs: DashboardRunVO[]): OverviewRunData[] {
    return runs.map((r) => ({
        run_id: r.run_id,
        title: r.run_name || r.team_label || r.run_id,
        org_id: org.id,
        org_slug: org.slug,
        realm_id: r.realm_id ?? null,
        realm_slug: r.realm_slug ?? null,
        team: r.team_label ?? null,
        status: r.status,
        phase: r.phase ?? null,
        started_at: typeof r.started_at === 'number' ? r.started_at : null,
        ended_at: typeof r.ended_at === 'number' ? r.ended_at : null,
    }));
}
