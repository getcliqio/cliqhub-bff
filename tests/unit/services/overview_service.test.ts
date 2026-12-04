import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OverviewService } from '../../../src/services/overview_service.js';
import { ApiError } from '../../../src/errors/api_error.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const ORG_C = '33333333-3333-4333-8333-333333333333';

const org = (id: string, slug: string, role = 'member') => ({ id, slug, display_name: slug.toUpperCase(), role, member_count: 1, scope_count: 1 });

function summary(over: Record<string, unknown> = {}) {
    return {
        ok: true,
        running: 2,
        runs_24h: { total: 6, completed: 5, failed: 1, cancelled: 0 },
        runs: [
            { run_id: 'r-wait', run_name: 'Needs input', status: 'waiting', team_label: '@cliq/dev', realm_id: 'realm-1', realm_slug: 'prod', phase: 'review', started_at: 3000, ended_at: null },
            { run_id: 'r-run', run_name: 'Build', status: 'running', team_label: '@cliq/dev', realm_id: 'realm-1', realm_slug: 'prod', phase: 'build', started_at: 2000, ended_at: null },
        ],
        runs_total: 2,
        ...over,
    };
}

function realms() {
    return {
        ok: true,
        realms: [
            { id: 'realm-1', slug: 'prod', org_slug: 'acme', name: 'Prod', last_activity_at: 10, daemons: { online: 2, stale: 0, offline: 1, total: 3 }, runs: { active: 2, awaiting_input: 1 } },
            { id: 'realm-2', slug: 'stage', org_slug: 'acme', name: 'Stage', last_activity_at: 20, daemons: { online: 1, total: 1 }, runs: { active: 0, awaiting_input: 0 } },
        ],
    };
}

describe('OverviewService', () => {
    const orgs_repo = { get: vi.fn() };
    const dash_repo = { summary: vi.fn(), realms: vi.fn() };
    let service: OverviewService;

    beforeEach(() => {
        vi.resetAllMocks();
        service = new OverviewService(orgs_repo as any, dash_repo as any);
    });

    it('asks Core for the caller\'s own orgs with the caller\'s token', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [] });
        await service.get({}, 'tok-effective');
        expect(orgs_repo.get).toHaveBeenCalledWith({ mine: true }, 'tok-effective');
    });

    it('returns an empty overview for a user with no orgs', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [] });
        const dto = await service.get({}, 't');
        expect(dto.orgs).toEqual([]);
        expect(dto.totals).toMatchObject({ orgs: 0, realms: 0, running: 0, ended_24h: 0 });
        expect(dto).toMatchObject({ runs: [], runs_total: 0 });
        expect(dto.partial).toBe(false);
        expect(dash_repo.summary).not.toHaveBeenCalled();
    });

    it('fans out summary + realms once per org, each with its own org_id', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [org(ORG_A, 'acme', 'owner'), org(ORG_B, 'beta')] });
        dash_repo.summary.mockResolvedValue(summary());
        dash_repo.realms.mockResolvedValue(realms());
        await service.get({}, 't');
        expect(dash_repo.summary.mock.calls.map((c) => c[0].org_id).sort()).toEqual([ORG_A, ORG_B].sort());
        expect(dash_repo.realms.mock.calls.map((c) => c[0].org_id).sort()).toEqual([ORG_A, ORG_B].sort());
        for (const call of [...dash_repo.summary.mock.calls, ...dash_repo.realms.mock.calls]) expect(call[1]).toBe('t');
    });

    it('maps one org: role, realm rollups, the dashboard counts', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [org(ORG_A, 'acme', 'owner')] });
        dash_repo.summary.mockResolvedValue(summary());
        dash_repo.realms.mockResolvedValue(realms());
        const dto = await service.get({}, 't');
        const o = dto.orgs[0];
        expect(o).toMatchObject({ id: ORG_A, slug: 'acme', display_name: 'ACME', role: 'owner', status: 'ok', error: null });
        expect(o.counts).toEqual({ running: 2, ended_24h: 6, completed_24h: 5, failed_24h: 1, cancelled_24h: 0 });
        // Sorted by recent activity; missing daemon fields default to 0.
        expect(o.realms.map((r) => r.slug)).toEqual(['stage', 'prod']);
        expect(o.realms[0]).toMatchObject({ org_id: ORG_A, org_slug: 'acme', daemons: { online: 1, stale: 0, offline: 0, total: 1 } });
        expect(o.realms[1]).toMatchObject({ awaiting_input: 1 });
    });

    it('one table across orgs: live runs first (newest started), then ended ones (newest ended); counts add up', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [org(ORG_A, 'acme'), org(ORG_B, 'beta')] });
        dash_repo.summary.mockImplementation(async ({ org_id: id }: { org_id: string }) => (id === ORG_A
            ? summary({ runs: [
                { run_id: 'a-live', status: 'running', started_at: 4000, ended_at: null },
                { run_id: 'a-done', status: 'completed', started_at: 100, ended_at: 900 },
            ], runs_total: 2 })
            : summary({ runs: [
                { run_id: 'b-wait', status: 'waiting', started_at: 5000, ended_at: null },
                { run_id: 'b-fail', status: 'failed', phase: 'ask', started_at: 200, ended_at: 950 },
                { run_id: 'b-stop', status: 'cancelled', started_at: 300, ended_at: 400 },
            ], runs_total: 7 })));
        dash_repo.realms.mockResolvedValue(realms());
        const dto = await service.get({}, 't');
        expect(dto.runs.map((r) => [r.run_id, r.status, r.org_slug])).toEqual([
            ['b-wait', 'waiting', 'beta'], ['a-live', 'running', 'acme'],
            ['b-fail', 'failed', 'beta'], ['a-done', 'completed', 'acme'], ['b-stop', 'cancelled', 'beta'],
        ]);
        expect(dto.runs_total).toBe(9);
        expect(dto.totals).toMatchObject({ orgs: 2, realms: 4, running: 4, ended_24h: 12, completed_24h: 10, failed_24h: 2 });
    });

    it('realm_id: every org’s summary is for that realm; the orgs and realms listed stay all of them', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [org(ORG_A, 'acme'), org(ORG_B, 'beta')] });
        dash_repo.summary.mockResolvedValue(summary());
        dash_repo.realms.mockResolvedValue(realms());
        const dto = await service.get({ realm_id: 'realm-1' }, 't');
        expect(dash_repo.summary.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining([{ org_id: ORG_A, realm_id: 'realm-1' }, { org_id: ORG_B, realm_id: 'realm-1' }]));
        expect(dash_repo.realms.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining([{ org_id: ORG_A }, { org_id: ORG_B }]));
        expect(dto.orgs.flatMap((o) => o.realms)).toHaveLength(4);
    });

    it('keeps other orgs when one org fails and flags partial', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [org(ORG_A, 'acme'), org(ORG_B, 'beta')] });
        dash_repo.summary.mockImplementation(async ({ org_id: id }: { org_id: string }) => {
            if (id === ORG_B) throw new ApiError('forbidden', 'No access to org', 403);
            return summary();
        });
        dash_repo.realms.mockResolvedValue(realms());
        const dto = await service.get({}, 't');
        expect(dto.partial).toBe(true);
        const beta = dto.orgs.find((o) => o.slug === 'beta')!;
        expect(beta).toMatchObject({ status: 'error', error: 'No access to org', realms: [] });
        expect(beta.counts.running).toBe(0);
        // Totals only include orgs that loaded.
        expect(dto.totals).toMatchObject({ orgs: 2, realms: 2, running: 2 });
    });

    it('hides non-API error details', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [org(ORG_A, 'acme')] });
        dash_repo.summary.mockResolvedValue(summary());
        dash_repo.realms.mockRejectedValue(new Error('ECONNRESET 10.0.0.4:4000'));
        const dto = await service.get({}, 't');
        expect(dto.orgs[0].error).toBe('Could not load rollups');
    });

    it('propagates a failure of the org list itself (e.g. expired session)', async () => {
        orgs_repo.get.mockRejectedValue(new ApiError('unauthorized', 'Session expired', 401));
        await expect(service.get({}, 't')).rejects.toMatchObject({ status: 401 });
    });

    it('filters by org_ids intersected with membership', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [org(ORG_A, 'acme'), org(ORG_B, 'beta')] });
        dash_repo.summary.mockResolvedValue(summary());
        dash_repo.realms.mockResolvedValue(realms());
        const dto = await service.get({ org_ids: [ORG_B] }, 't');
        expect(dto.orgs.map((o) => o.slug)).toEqual(['beta']);
        expect(dash_repo.summary).toHaveBeenCalledTimes(1);
    });

    it('rejects org_ids the caller is not a member of (403, no fan-out)', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [org(ORG_A, 'acme')] });
        await expect(service.get({ org_ids: [ORG_A, ORG_C] }, 't')).rejects.toMatchObject({ status: 403, code: 'forbidden' });
        expect(dash_repo.summary).not.toHaveBeenCalled();
    });

    it('bounds parallel org fetches', async () => {
        const many = Array.from({ length: 10 }, (_, i) => org(`00000000-0000-4000-8000-00000000000${i}`.slice(0, 36), `o${i}`));
        orgs_repo.get.mockResolvedValue({ orgs: many });
        let in_flight = 0;
        let peak = 0;
        dash_repo.summary.mockImplementation(async () => {
            in_flight++;
            peak = Math.max(peak, in_flight);
            await new Promise((r) => setTimeout(r, 5));
            in_flight--;
            return summary({ runs: [] });
        });
        dash_repo.realms.mockResolvedValue({ realms: [] });
        const dto = await service.get({}, 't');
        expect(dto.orgs).toHaveLength(10);
        expect(dto.orgs.map((o) => o.slug)).toEqual(many.map((o) => o.slug)); // order preserved
        expect(peak).toBeLessThanOrEqual(OverviewService.CONCURRENCY);
    });

    it('caps the table at 100 runs', async () => {
        orgs_repo.get.mockResolvedValue({ orgs: [org(ORG_A, 'acme'), org(ORG_B, 'beta')] });
        const many = (p: string) => Array.from({ length: 80 }, (_, i) => ({ run_id: `${p}${i}`, status: 'running', started_at: i }));
        dash_repo.summary.mockImplementation(async ({ org_id: id }: { org_id: string }) => summary({ runs: many(id === ORG_A ? 'a' : 'b'), runs_total: 80 }));
        dash_repo.realms.mockResolvedValue(realms());
        const dto = await service.get({}, 't');
        expect(dto.runs).toHaveLength(OverviewService.MAX_RUNS);
        expect(dto.runs[0]!.started_at).toBe(79);
        expect(dto.runs_total).toBe(160);
    });

    it('composes the bell summary through InboxService over the selected orgs', async () => {
        const inbox = { summary: vi.fn().mockResolvedValue({ new_count: 2, capped: false, latest: [], status: 'ok' }) };
        const svc = new OverviewService(orgs_repo as any, dash_repo as any, inbox as any);
        orgs_repo.get.mockResolvedValue({ orgs: [org(ORG_A, 'acme'), org(ORG_B, 'beta')] });
        dash_repo.summary.mockResolvedValue(summary());
        dash_repo.realms.mockResolvedValue(realms());
        const dto = await svc.get({ org_ids: [ORG_B], inbox_seen_ms: 123 }, 't');
        expect(inbox.summary).toHaveBeenCalledWith({ orgs: [expect.objectContaining({ id: ORG_B })], seen_ms: 123 }, 't');
        expect(dto.inbox).toMatchObject({ new_count: 2, status: 'ok' });
    });

    it('an inbox failure never fails the overview', async () => {
        const inbox = { summary: vi.fn().mockRejectedValue(new Error('down')) };
        const svc = new OverviewService(orgs_repo as any, dash_repo as any, inbox as any);
        orgs_repo.get.mockResolvedValue({ orgs: [] });
        const dto = await svc.get({}, 't');
        expect(dto.inbox).toEqual({ new_count: 0, capped: false, latest: [], status: 'error' });
    });
});
