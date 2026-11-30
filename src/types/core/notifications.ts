/**
 * Notifications — rules, channels and in-app notifications as Core sends them
 * (`/v1/{orgs,realms}/get_notification_rules`, `/v1/notification_channels/get`, `/v1/notifications/get`).
 */

/** A notification rule (`get_notification_rules`). */
export interface NotifRuleVO {
    id: string;
    realm_id: string | null;
    org_id: string | null;
    event: string;
    channel_id: string;
    priority: number;
    /** Who the rule tells: `invitee`, `org_owners`, `inviter` or user ids; null → the channel's own destinations. */
    /** Set on the rules every org is seeded with. */
    system_key: string | null;
    /** A locked rule cannot be changed or removed (409 `locked`). */
    locked: boolean;
    lock_reason: string | null;
    /** Switched on (Core default true; older Cores omit it). */
    enabled?: boolean;
    /** Set when the rule goes to a person (their personal channel): who — never their addresses. */
    person?: { user_id: string; username: string; display_name: string | null } | null;
    created_at?: number;
    updated_at?: number;
}

/** One channel destination as Core stores it; extra keys depend on `type` (channel_id, address, url, …). */
export interface NotifDestinationVO {
    type: string;
    [key: string]: unknown;
}

/** A notification channel with its destinations (`notification_channels/get`). */
export interface NotifChannelVO {
    id: string;
    realm_id: string | null;
    org_id: string | null;
    user_id: string | null;
    name: string;
    destinations: NotifDestinationVO[];
    enabled: number | boolean;
    /** Set on the channels every org is seeded with. */
    system_key: string | null;
    /** A locked channel cannot be changed or removed (409 `locked`). */
    locked: boolean;
    lock_reason: string | null;
    /** What the channel is for, in a line (optional). */
    description?: string | null;
    rule_count?: number;
    /** Whether a Hug can ask it: no external destinations (PLAN-gethugs-partner-notifications.md §R); and why not. */
    huggable?: { ok: boolean; reason?: string };
    /** The installed teams whose Hugs ask it: realm, team, phase. */
    used_for_hugs?: Array<{ realm: string; team: string; phase: string }>;
    /** On an update: what the change does to Hugs (adding external destinations makes it not huggable). */
    hug_warnings?: string[];
}

/** In-app inbox row from Core `POST /v1/notifications/get` (per org). */
export interface InAppNotificationVO {
    id: string;
    event: string;
    title: string | null;
    message: string | null;
    realm_id: string | null;
    realm_slug: string | null;
    user_id: string | null;
    team: string | null;
    run_id: string | null;
    phase: string | null;
    severity: string | null;
    payload?: Record<string, unknown> | null;
    created_at: number;
    /** When it stopped needing anything (a Hug's item: its person answered, or the Hug ended). */
    done_at?: number | null;
}

/** A page of in-app notifications (`notifications/get`). */
export interface InAppNotificationPageVO {
    items: InAppNotificationVO[];
    total: number;
}
