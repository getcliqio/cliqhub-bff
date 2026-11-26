/**
 * Realm › Teams — a realm's teams: the version the realm runs, the online daemons not on it, and each
 * team's latest published version (request schema + response data).
 *
 * Routes (controllers/realm_teams_controller.ts):
 *   POST /v1/realm_teams/get
 *
 * BFF composition over Core: `/v1/realms/get_by_id` → `/v1/teams/get { realm_id }` (page + one per
 * chip count) + `/v1/teams/get_versions { latest_only }` for published teams on the page.
 */

import type { TeamTreeNode } from '../lib/team_tree.js';
import { z } from 'zod';
import type { ControlRealmData } from './realm_inbox_types.js';
import { RealmRefFields } from './realm_ref.js';
import { sort_fields } from './list_sort.js';

// ─── Inputs ─────────────────────────────────────────────────────────────────

/** POST /v1/realm_teams/get */
export const RealmTeamsGetInput = z.object({
    ...RealmRefFields,
    q: z.string().trim().min(1).max(200).optional()
        .describe('Match on team name (a search covers every team, sub-teams too)'),
    show: z.enum(['teams', 'recent', 'all']).optional()
        .describe('teams (default): top-level — not run by another team in this realm, or also started directly; recent: started directly, newest first; all: every team'),
    limit: z.number().int().min(1).max(100).optional()
        .describe('Page size (max 100)'),
    offset: z.number().int().min(0).optional()
        .describe('Zero-based page offset'),
    ...sort_fields(['team', 'origin', 'coverage'], 'default team asc'),
}).strict();
export type RealmTeamsGetInput = z.infer<typeof RealmTeamsGetInput>;

// ─── Response data ──────────────────────────────────────────────────────────

/** One team row: version / update hint and daemon coverage. */
export interface RealmTeamRowData {
    /** The teams it calls directly, as installed (`@scope/slug`; S9 flat view). */
    uses?: string[];
    /** The listed teams that call it (S9 flat view). */
    used_by?: string[];
    /** Catalog team id (published teams; null for local installs): what realms/add_team and remove_team take. */
    team_id: string | null;
    /** The id of the version this realm runs (null when not on its list): "Update them" sends it back. */
    version_id: string | null;
    scope: string | null;
    slug: string;
    label: string;
    /** The version this realm runs (on its team list); for a team only daemons report, what they report. */
    version: string | null;
    latest_version: string | null;
    /** Who published the latest version and when (published teams; null when unknown or before Core recorded it). */
    latest_published_by: { id: string; username: string | null; display_name: string | null } | null;
    latest_published_at: number | null;
    update_available: boolean;
    origin: 'hub' | 'cli';
    /** On the realm's team list (vs only found on a daemon). */
    in_team_list: boolean;
    /** Online realm daemons with this team installed / online daemons. */
    installed_count: number;
    online_daemon_count: number;
    /** Online daemons not on the realm's version (older, or not installed); null when not on the realm's list. */
    online_stale: number | null;
    /** Unpinned sub-teams with a newer published version than the realm's tree has (S8); null for a team not on the list. */
    sub_team_updates: number | null;
    last_run_at: number | null;
    missing_agents: string[];
    /** What the team does (catalog); null for CLI-installed teams. */
    description: string | null;
    /** When to start this team, and when to start another one (team.yml, the realm's version). */
    use_when: string[];
    not_for: string[];
    /** The inputs a run must be given. */
    required_inputs: Array<{ name: string; description: string | null }>;
}

/** `realm_teams/get` — one page of a realm's teams. */
export interface RealmTeamsData {
    realm: ControlRealmData;
    items: RealmTeamRowData[];
    total: number;
    offset: number;
    limit: number;
    /** `sort_by` keys this list applies. */
    sortable: string[];
    /** The view applied: `all` on a search, or when the whole list couldn't be read. */
    show: 'teams' | 'recent' | 'all';
    /** How many teams each view has; null when the whole list couldn't be read. */
    counts: { teams: number; recent: number; all: number } | null;
    /** The realm's teams as their installed tree (S9, the default view); null when the whole list couldn't be read. */
    tree: TeamTreeNode[] | null;
}
