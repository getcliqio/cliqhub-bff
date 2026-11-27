/**
 * Run detail — one run with its phases, labels, realm and open Hugs.
 *
 * Composes Core: `/v1/runs/get_by_id` (required) → `/v1/runs/get_status` (phases)
 * + `/v1/runs/get { realm_id, query: run_id }` (team / workspace labels)
 * + `/v1/realms/get_by_id { realm_id }` + `/v1/hugs/get { run_id }` (the run's Hugs: the open ones, and every round)
 * + `/v1/artifacts/get { run_id }` (stored files and run records)
 * + `/v1/artifacts/get_by_id` for each phase output too long for the list preview
 * + `/v1/runs/get { parent_run_id }` (sub-team runs it spawned)
 * + `/v1/runs/get_by_id` of the parent (a sub-team run only)
 * The run is read with `with_history: true`: its lifecycle (started / resume requested by
 * whom / resumed / failed / completed) → attempts, with no extra call.
 */

import type { ControlRepository } from '../repositories/control_repository.js';
import type { ControlArtifactVO, ControlHugVO, ControlRealmVO, ControlRunPhaseVO, ControlRunVO } from '../types/core/control.js';
import type { InboxSectionStatusData } from '../schemas/realm_inbox_types.js';
import type {
    RunDetailAttemptData, RunDetailData, RunDetailGetInput, RunDetailHugRoundData, RunDetailParentData, RunDetailPhaseOutputData, RunDetailSectionKey,
    RunPhaseDefData,
} from '../schemas/run_detail_types.js';
import type { TeamsRepository } from '../repositories/teams_repository.js';
import { ApiError } from '../errors/api_error.js';
import { read_failure, type HugReader } from './run_failure.js';
import { to_control_realm_data, to_section_data } from '../mappers/realm_inbox_mapper.js';
import {
    RUN_LIFECYCLE_EVENTS,
    derive_run_attempts,
    to_run_attempts_from_history,
    to_run_detail_artifact_data,
    to_run_detail_child_data,
    to_run_detail_parent_data,
    to_run_detail_phase_data,
    to_run_detail_phase_output_data,
    to_run_detail_hug_data,
    to_run_detail_round_data,
    to_run_phase_def,
} from '../mappers/run_detail_mapper.js';
import { get_logger } from '../lib/log.js';
import { warn_rejected } from '../lib/best_effort.js';

const log = get_logger('svc.run_detail');

/** A run's Hugs as rounds, numbered by order within each phase (a gate sent back and a follow-up ask both count). */
function numbered_rounds(hugs: ControlHugVO[]): RunDetailHugRoundData[] {
    const seen = new Map<string, number>();
    return hugs.map((h) => {
        const n = (seen.get(h.phase ?? '') ?? 0) + 1;
        seen.set(h.phase ?? '', n);
        return { ...to_run_detail_round_data(h), round: n };
    });
}

/** At most this many cut-off phase outputs are read in full per request. */
const MAX_FULL_OUTPUT_READS = 25;
/** Grandparents read above a sub-team run's parent. */
const MAX_ANCESTORS = 3;

/**
 * Run detail: the run row plus its phases, labels (team / workspace names
 * only present on the list read), realm and open Hugs — composed here
 * so the SPA makes a single `POST /v1/run_detail/get` per poll.
 */
export class RunDetailService {
    /**
     * @param _control - Core control-plane reads.
     * @param _orgs - Org list (resolves the realm's org id for the events read); without it
     *   attempts are reconstructed from the phases.
     */
    /**
     * @param _control - Core control-plane reads.
     * @param _read_hug - Hug read by id, for "why it failed" on a run that stopped at a review.
     */
    constructor(
        private readonly _control: ControlRepository,
        private readonly _read_hug: HugReader | null = null,
        /** Team reads for the run's phase definitions ("what this phase does"); without it none are sent. */
        private readonly _teams: Pick<TeamsRepository, 'get_by_id' | 'get_phases'> | null = null,
    ) {}

    /**
     * The run's team version, phase by phase, as team.yml defines it (best-effort: [] on any failure).
     * The run's label (`@scope/name`) names the catalog team; its `team_version_id` the version.
     */
    private async _phase_defs(run: ControlRunVO, token: string): Promise<RunPhaseDefData[]> {
        if (!this._teams) return [];
        const r = run as ControlRunVO & { team_label?: string | null; team_version_id?: string | null };
        const version_id = typeof r.team_version_id === 'string' && r.team_version_id ? r.team_version_id : undefined;
        try {
            let team_id: string | null = null;
            const label = /^@?([^/\s]+)\/([^/\s]+)$/.exec(r.team_label ?? '');
            if (label) {
                const team = await this._teams.get_by_id({ scope: label[1], name: label[2] }, token).catch(() => null) as { id?: string } | null;
                team_id = team?.id ?? null;
            }
            if (!team_id && typeof r.team_id === 'string' && /^[0-9a-f-]{36}$/i.test(r.team_id)) team_id = r.team_id;
            if (!team_id) return [];
            const out = await this._teams.get_phases({ team_id, ...(version_id ? { version_id } : {}) }, token);
            return (out?.phases ?? []).map(to_run_phase_def).filter((d): d is RunPhaseDefData => Boolean(d));
        } catch (err) {
            log.warn('run_detail_phase_defs_failed', { run_id: run.run_id, error: err instanceof Error ? err.message : String(err) });
            return [];
        }
    }

    /**
     * The run plus best-effort phases, labels, realm and this run's open Hugs.
     * 404 when Core has no such run; a run without a realm skips the realm reads.
     *
     * @param params - `{ run_id }`
     * @param token - Caller's Core token (session target_token).
     */
    async get(params: RunDetailGetInput, token: string): Promise<RunDetailData> {
        const { run_id } = params;
        // The run itself is required; everything else is best-effort.
        const run = await this._control.run_by_id(run_id, token, { with_history: true });
        if (!run) throw ApiError.not_found('Run not found');

        const realm_id = run.realm_id ?? null;
        const skip = Promise.reject(new ApiError('not_applicable', 'Run has no realm', 409));
        // Mark `skip` handled up front: allSettled below reports it as a section
        // status, but it may be created without being passed there.
        skip.catch(() => undefined);

        const parent_run_id = typeof run.parent_run_id === 'string' && run.parent_run_id ? run.parent_run_id : null;
        const phase_defs_p = this._phase_defs(run, token);
        const [phases, labels, realm, hugs, artifacts, children, parent] = await Promise.allSettled([
            this._control.run_phases(run_id, token),
            realm_id ? this._control.runs({ realm_id, query: run_id, limit: 5 }, token) : skip,
            realm_id ? this._control.realm_by_id(realm_id, token) : skip,
            this._control.run_hugs(run_id, token),
            this._control.run_artifacts(run_id, token),
            this._control.child_runs(run_id, token),
            parent_run_id ? this._control.run_by_id(parent_run_id, token) : Promise.resolve(null),
        ]);

        // `skip` is a run without a realm, not a failure — don't warn about it.
        if (realm_id) warn_rejected(log, 'run_detail_section_failed', { phases, labels, realm, hugs, artifacts, children, parent }, { run_id, realm_id });
        else warn_rejected(log, 'run_detail_section_failed', { phases, artifacts, children, parent }, { run_id });

        const realm_vo: ControlRealmVO | null = realm.status === 'fulfilled' ? realm.value : null;
        const phase_rows: ControlRunPhaseVO[] = phases.status === 'fulfilled' ? phases.value : [];
        // History comes with the run (Core API 7+); older Cores: rebuilt from the phases.
        const events: PromiseSettledResult<null> = { status: 'fulfilled', value: null };
        const { attempts, attempts_source } = this._attempts(run, phase_rows, phases.status === 'fulfilled');

        const match: ControlRunVO | undefined = labels.status === 'fulfilled'
            ? labels.value.items.find((r) => r.run_id === run_id)
            : undefined;

        const phase_outputs = artifacts.status === 'fulfilled'
            ? await this._phase_outputs(artifacts.value, token, run_id)
            : [];
        // Why it stopped (best-effort: a failure here leaves the card out, not the page).
        const failure = await read_failure(
            this._control, this._read_hug, run, phase_rows,
            children.status === 'fulfilled' ? children.value.items : [], token,
        ).catch((err: unknown) => {
            log.warn('run_failure_failed', { run_id, error: err instanceof Error ? err.message : String(err) });
            return null;
        });

        const sections: Record<RunDetailSectionKey, InboxSectionStatusData> = {
            phases: to_section_data(phases),
            labels: to_section_data(labels),
            realm: to_section_data(realm),
            hugs: to_section_data(hugs),
            artifacts: to_section_data(artifacts),
            events: to_section_data(events),
            parent: to_section_data(parent),
            children: to_section_data(children),
        };

        return {
            run: {
                ...run,
                history: undefined,
                team_label: run.team_label ?? match?.team_label ?? null,
                workspace_name: run.workspace_name ?? match?.workspace_name ?? null,
            },
            phases: phases.status === 'fulfilled' ? phases.value.map(to_run_detail_phase_data) : [],
            realm: realm.status === 'fulfilled' ? to_control_realm_data(realm.value) : null,
            hugs: hugs.status === 'fulfilled' ? hugs.value.filter((h) => (h.status ?? 'open') === 'open').map(to_run_detail_hug_data) : [],
            hug_rounds: hugs.status === 'fulfilled' ? numbered_rounds(hugs.value) : [],
            artifacts: artifacts.status === 'fulfilled' ? artifacts.value.map(to_run_detail_artifact_data) : [],
            phase_outputs,
            phase_defs: await phase_defs_p,
            attempts,
            attempts_source,
            parent: to_run_detail_parent_data(run, parent.status === 'fulfilled' ? parent.value : null, {
                realm_slug: realm_vo?.slug ?? null,
                org_slug: realm_vo?.org_slug ?? null,
            }),
            children: children.status === 'fulfilled' ? children.value.items.map(to_run_detail_child_data) : [],
            ancestors: await this._ancestors(run, parent.status === 'fulfilled' ? parent.value : null, token, {
                realm_slug: realm_vo?.slug ?? null, org_slug: realm_vo?.org_slug ?? null,
            }),
            failure,
            sections,
            // A run without a realm has nothing more to load — that is not "partial".
            partial: realm_id
                ? Object.values(sections).some((s) => s.status === 'error')
                : (['phases', 'artifacts', 'events', 'parent', 'children'] as const).some((k) => sections[k].status === 'error'),
        };
    }

    /**
     * The chain of runs above a sub-team run, outermost first: the parent (already read), then
     * each grandparent (`runs/get_by_id`, up to {@link MAX_ANCESTORS} hops, best-effort).
     */
    private async _ancestors(
        run: ControlRunVO,
        parent: ControlRunVO | null,
        token: string,
        where: { realm_slug: string | null; org_slug: string | null },
    ): Promise<RunDetailParentData[]> {
        const first = to_run_detail_parent_data(run, parent, where);
        if (!first) return [];
        const chain = [first];
        let cur = parent;
        for (let hop = 0; cur?.parent_run_id && hop < MAX_ANCESTORS; hop++) {
            let up: ControlRunVO | null = null;
            try {
                up = await this._control.run_by_id(String(cur.parent_run_id), token);
            } catch (err) {
                log.warn('run_ancestor_read_failed', { run_id: cur.parent_run_id, error: err instanceof Error ? err.message : String(err) });
            }
            const entry = to_run_detail_parent_data(cur, up, where);
            if (entry) chain.unshift(entry);
            cur = up;
        }
        return chain;
    }

    /**
     * The run's attempts: from its lifecycle events when any are visible, else
     * reconstructed from the phases' attempt history. Null when the events read
     * failed (the page shows no attempt history rather than a wrong one).
     */
    private _attempts(
        run: ControlRunVO,
        phases: ControlRunPhaseVO[],
        phases_ok: boolean,
    ): { attempts: RunDetailAttemptData[] | null; attempts_source: 'events' | 'phases' | null } {
        if (Array.isArray(run.history) && run.history.length) {
            const from_history = to_run_attempts_from_history(run.history, run);
            if (from_history.length) return { attempts: from_history, attempts_source: 'events' };
        }
        if (!phases_ok) return { attempts: null, attempts_source: null };
        return { attempts: derive_run_attempts(phases, run), attempts_source: 'phases' };
    }

    /**
     * The run's phase outputs read for display, oldest first. The artifact list
     * carries only a preview; an output longer than that is read in full
     * (`artifacts/get_by_id`), and kept as its preview when that read fails.
     */
    private async _phase_outputs(artifacts: ControlArtifactVO[], token: string, run_id: string): Promise<RunDetailPhaseOutputData[]> {
        const outputs = artifacts
            .filter((a) => a.source === 'record' && a.kind === 'output')
            .sort((a, b) => (Number(a.created_at) || 0) - (Number(b.created_at) || 0));
        let reads = 0;
        return Promise.all(outputs.map(async (a) => {
            const preview = a.content_preview ?? '';
            // Core cuts a long record to its start plus "\n…"; anything else is the whole text.
            const whole = !preview.endsWith('\n…') || Buffer.byteLength(preview, 'utf8') === Number(a.size_bytes);
            if (whole) return to_run_detail_phase_output_data(a, preview, true);
            if (reads >= MAX_FULL_OUTPUT_READS) return to_run_detail_phase_output_data(a, preview, false);
            reads += 1;
            try {
                const full = await this._control.artifact_by_id(String(a.artifact_id), token);
                if (typeof full?.content === 'string') return to_run_detail_phase_output_data(a, full.content, true);
            } catch (err) {
                log.warn('phase_output_read_failed', { run_id, artifact_id: a.artifact_id, error: err instanceof Error ? err.message : String(err) });
            }
            return to_run_detail_phase_output_data(a, preview, false);
        }));
    }
}
