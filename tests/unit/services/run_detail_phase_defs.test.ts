/** Run detail: each phase as the run's team version defines it ("what this phase does"; PLAN-run-page S1). */
import { describe, it, expect, vi } from 'vitest';
import { RunDetailService } from '../../../src/services/run_detail_service.js';
import { to_run_phase_def } from '../../../src/mappers/run_detail_mapper.js';

function control(run: Record<string, unknown>) {
    return {
        run_by_id: vi.fn(async () => run),
        run_phases: vi.fn(async () => []),
        runs: vi.fn(async () => ({ items: [], total: 0 })),
        realm_by_id: vi.fn(async () => ({ id: 'r1', slug: 'prod', name: 'Prod', org_slug: 'acme' })),
        run_hugs: vi.fn(async () => []),
        run_artifacts: vi.fn(async () => []),
        child_runs: vi.fn(async () => ({ items: [], total: 0 })),
    };
}

const PHASES = [
    { name: 'analyze-and-build', type: 'standard', agent: 'cursor', description: 'Writes the parser code', depends_on: ['classify'] },
    { name: 'validate-output', type: 'gate', agent: 'cursor', depends_on: ['analyze-and-build'], route_targets: ['analyze-and-build'], max_iterations: 3 },
    { name: 'run-tests', agent: 'exec', commands: [{ run: 'pytest tests' }, 'mypy .'] },
    { name: 'approve', agent: 'hug', depends_on: ['run-tests'] },
    { name: 'review-fields', hug: { name: 'field-review' } },
    { name: 'confirm', type: 'team', team: '@measureone/confirm-choice' },
    { description: 'no name: skipped' },
];

describe('to_run_phase_def', () => {
    it('reads team.yml as written: description, route targets, commands, the hug, the sub-team', () => {
        const d = PHASES.map(to_run_phase_def);
        expect(d[0]).toMatchObject({ name: 'analyze-and-build', type: 'standard', agent: 'cursor', description: 'Writes the parser code', depends_on: ['classify'], hug: null });
        expect(d[1]).toMatchObject({ type: 'gate', description: null, route_targets: ['analyze-and-build'], max_iterations: 3 });
        expect(d[2]).toMatchObject({ type: 'standard', commands: ['pytest tests', 'mypy .'] });
        expect(d[3]).toMatchObject({ hug: 'approval' });
        expect(d[4]).toMatchObject({ hug: 'field-review' });
        expect(d[5]).toMatchObject({ type: 'team', team: '@measureone/confirm-choice' });
        expect(d[6]).toBeNull();
    });
});

describe('RunDetailService phase_defs', () => {
    it('reads the run\'s team (by its label) at the run\'s version', async () => {
        const teams = {
            get_by_id: vi.fn(async () => ({ id: 'team-uuid' })),
            get_phases: vi.fn(async () => ({ team_id: 'team-uuid', version_id: 'v1', version: '2.6.4', phases: PHASES })),
        };
        const run = { run_id: 'r', state: 'completed', realm_id: 'r1', team_label: '@measureone/paystub', team_version_id: '11111111-1111-4111-8111-111111111111' };
        const d = await new RunDetailService(control(run) as any, null, teams as any).get({ run_id: 'r' }, 'tok');
        expect(teams.get_by_id).toHaveBeenCalledWith({ scope: 'measureone', name: 'paystub' }, 'tok');
        expect(teams.get_phases).toHaveBeenCalledWith({ team_id: 'team-uuid', version_id: '11111111-1111-4111-8111-111111111111' }, 'tok');
        expect(d.phase_defs!.map((p) => p.name)).toEqual(['analyze-and-build', 'validate-output', 'run-tests', 'approve', 'review-fields', 'confirm']);
    });

    it('a failing read leaves the definitions out, not the page', async () => {
        const teams = { get_by_id: vi.fn(async () => ({ id: 'team-uuid' })), get_phases: vi.fn(async () => { throw new Error('down'); }) };
        const d = await new RunDetailService(control({ run_id: 'r', state: 'failed', realm_id: 'r1', team_label: '@a/b' }) as any, null, teams as any).get({ run_id: 'r' }, 'tok');
        expect(d.phase_defs).toEqual([]);
        expect(d.run.run_id).toBe('r');
    });

    it('without a teams reader (older wiring) there are none', async () => {
        const d = await new RunDetailService(control({ run_id: 'r', state: 'failed', realm_id: 'r1' }) as any).get({ run_id: 'r' }, 'tok');
        expect(d.phase_defs).toEqual([]);
    });
});
