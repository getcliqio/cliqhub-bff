import { describe, it, expect } from 'vitest';
import { to_run_row } from '../../../src/mappers/realm_runs_mapper.js';
import type { ControlRunVO } from '../../../src/types/core/control.js';

/** A minimal Core run with all optional fields populated. */
function core_run(overrides: Partial<ControlRunVO> & { team_version?: string } = {}): ControlRunVO {
    return {
        run_id: 'r1',
        run_name: 'nightly',
        team_label: '@acme/qa',
        team_id: 't1',
        state: 'completed',
        current_phase: 'build',
        daemon_id: 'd1',
        origin: 'hub',
        team_version: 'v3.0',
        started_at: 1000,
        completed_at: 2000,
        last_updated_at: 1500,
        error: 'oops',
        ...overrides,
    } as ControlRunVO;
}

describe('to_run_row', () => {
    it('maps all fields from a fully populated Core run', () => {
        const row = to_run_row(core_run());
        expect(row).toEqual({
            run_id: 'r1',
            run_name: 'nightly',
            team: '@acme/qa',
            state: 'completed',
            current_phase: 'build',
            daemon_id: 'd1',
            origin: 'hub',
            // Older Core (no started_by): nobody.
            started_by: null,
            version: 'v3.0',
            started_at: 1000,
            // Older Core (API < 10): never resumed.
            resumed_at: null,
            completed_at: 2000,
            updated_at: 1500,
            error: 'oops',
            // Not a sub-team run: no main run.
            parent: null,
        });
    });

    it('started_by: the person Core names (API 8); null when Core has none', () => {
        expect(to_run_row(core_run({ started_by: { id: 'u1', username: 'sapan', display_name: 'Sapan Shah' } })).started_by)
            .toEqual({ id: 'u1', username: 'sapan', display_name: 'Sapan Shah' });
        expect(to_run_row(core_run({ started_by: null })).started_by).toBeNull();
    });

    it('resumed_at: when Core last resumed it (API 10); null when never resumed or missing', () => {
        expect(to_run_row(core_run({ resumed_at: 1800 })).resumed_at).toBe(1800);
        expect(to_run_row(core_run({ resumed_at: null })).resumed_at).toBeNull();
        expect(to_run_row(core_run()).resumed_at).toBeNull();
    });

    it('a sub-team run carries its main run (id and the phase that started it)', () => {
        const row = to_run_row(core_run({ parent_run_id: 'main-1', parent_phase: 'call-universe' } as any));
        expect(row.parent).toEqual({ run_id: 'main-1', run_name: null, phase: 'call-universe' });
    });

    it('maps origin → origin and team_version → version as strings', () => {
        const row = to_run_row(core_run({ origin: 'cli', team_version: 'v1.2' } as any));
        expect(row.origin).toBe('cli');
        expect(row.version).toBe('v1.2');
    });

    it('origin defaults to null when missing or non-string', () => {
        /** No origin field at all. */
        const without = core_run();
        delete (without as any).origin;
        expect(to_run_row(without).origin).toBeNull();

        /** Non-string origin (numeric). */
        expect(to_run_row(core_run({ origin: 123 } as any)).origin).toBeNull();
    });

    it('version defaults to null when team_version is missing or non-string', () => {
        /** No team_version field. */
        const without = core_run();
        delete (without as any).team_version;
        expect(to_run_row(without).version).toBeNull();

        /** Non-string team_version (boolean). */
        expect(to_run_row(core_run({ team_version: true } as any)).version).toBeNull();
    });

    it('optional text fields fall back to null', () => {
        const sparse = core_run({
            run_name: undefined,
            team_label: undefined,
            team_id: undefined,
            current_phase: undefined,
            daemon_id: undefined,
            started_at: undefined,
            completed_at: undefined,
            last_updated_at: undefined,
            error: undefined,
        });
        delete (sparse as any).origin;
        delete (sparse as any).team_version;
        const row = to_run_row(sparse);
        expect(row.run_name).toBeNull();
        expect(row.team).toBeNull();
        expect(row.current_phase).toBeNull();
        expect(row.daemon_id).toBeNull();
        expect(row.origin).toBeNull();
        expect(row.version).toBeNull();
        expect(row.started_at).toBeNull();
        expect(row.completed_at).toBeNull();
        expect(row.updated_at).toBeNull();
        expect(row.error).toBeNull();
    });
});
