import { describe, it, expect } from 'vitest';
import {
    to_overview_org_data, to_overview_error_org_data, to_overview_runs,
    sum_overview_counts, empty_overview_counts,
} from '../../../src/mappers/overview_mapper.js';

const ORG = { id: 'o1', slug: 'acme', display_name: '', role: 'owner', member_count: 1, scope_count: 1, status: 'active', owner: null, deleted_at: null } as any;

describe('overview mapper', () => {
    it('org: the dashboard counts from the summary (running, and the last 24 hours by outcome), realms newest first', () => {
        const o = to_overview_org_data(ORG, { running: 1, runs_24h: { total: 5, completed: 3, failed: 1, cancelled: 1 } }, {
            realms: [
                { id: 'r1', slug: 'a', name: '', last_activity_at: 1 },
                { id: 'r2', slug: 'b', name: 'B', last_activity_at: 5, runs: { awaiting_input: 2 } },
            ],
        } as any);
        expect(o).toMatchObject({ display_name: 'acme', status: 'ok', error: null });
        expect(o.counts).toEqual({ running: 1, ended_24h: 5, completed_24h: 3, failed_24h: 1, cancelled_24h: 1 });
        expect(o.realms.map((r) => [r.slug, r.name, r.awaiting_input])).toEqual([['b', 'B', 2], ['a', 'a', 0]]);
        expect(o.realms[0]).not.toHaveProperty('needs_you');
    });

    it('error card has zero counts and no realms', () => {
        expect(to_overview_error_org_data(ORG, 'nope')).toMatchObject({ status: 'error', error: 'nope', realms: [], counts: empty_overview_counts() });
    });

    it('org cards carry the org\'s lifecycle state', () => {
        const waiting = { ...ORG, status: 'waiting_for_owner' };
        expect(to_overview_org_data(waiting, {}, { realms: [] } as any)).toMatchObject({ org_status: 'waiting_for_owner', status: 'ok' });
        expect(to_overview_error_org_data(waiting, 'nope')).toMatchObject({ org_status: 'waiting_for_owner', status: 'error' });
    });

    it('runs: the table rows, tagged with the org; the title falls back to the team, then the id', () => {
        const runs = to_overview_runs(ORG, [
            { run_id: 'r', run_name: 'Build', status: 'waiting', phase: 'review', realm_id: 'x', realm_slug: 'prod', started_at: 7 },
            { run_id: 's', status: 'failed', team_label: 'T', phase: 'ask', started_at: 1, ended_at: 9 },
        ]);
        expect(runs).toEqual([
            { run_id: 'r', title: 'Build', org_id: 'o1', org_slug: 'acme', realm_id: 'x', realm_slug: 'prod', team: null, status: 'waiting', phase: 'review', started_at: 7, ended_at: null },
            { run_id: 's', title: 'T', org_id: 'o1', org_slug: 'acme', realm_id: null, realm_slug: null, team: 'T', status: 'failed', phase: 'ask', started_at: 1, ended_at: 9 },
        ]);
    });

    it('sums counts', () => {
        const c = { ...empty_overview_counts(), running: 1, failed_24h: 2 };
        expect(sum_overview_counts([c, c])).toMatchObject({ running: 2, failed_24h: 4, ended_24h: 0 });
    });
});
