import {displayNameOf} from './display_name';

import {capturesVideo} from '../conference/signaling/modules/consent';
import manifest from '../manifest';
import {isConsentPending, type ConsentSliceState} from '../store/slice_consent';
import {incomingCallDeadline, type IncomingCall} from '../store/slice_incoming_calls';
import {OUTGOING_CALL_RING_MS, REJOIN_MAX_ATTEMPTS, type DirectCallOutcomeState, type KickedFrom, type ReconnectFailure} from '../store/slice_session';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyState = any;

export {selectCurrentDisplayName} from './display_name';

export const PLUGIN_STATE_KEY = `plugins-${manifest.id}`;

const stateKey = PLUGIN_STATE_KEY;

// Session selectors

export function selectSessionStatus(state: AnyState): string {
    return state?.[stateKey]?.session?.status ?? 'idle';
}

export function selectIsHost(state: AnyState): boolean {
    return state?.[stateKey]?.session?.isHost ?? false;
}

export function selectIsRoomOwner(state: AnyState): boolean {
    return state?.[stateKey]?.session?.isRoomOwner ?? false;
}

export function selectLocalParticipantId(state: AnyState): string | undefined {
    return state?.[stateKey]?.session?.localParticipantId;
}

export function selectPinnedParticipantId(state: AnyState): string | undefined {
    return state?.[stateKey]?.session?.pinnedParticipantId as string | undefined;
}

export function selectIsExpanded(state: AnyState): boolean {
    return state?.[stateKey]?.session?.expanded ?? false;
}

export function selectIsMinimized(state: AnyState): boolean {
    return state?.[stateKey]?.session?.minimized === true;
}

export function selectJoinedAt(state: AnyState): number | undefined {
    return state?.[stateKey]?.session?.joinedAt as number | undefined;
}

export function selectSession(state: AnyState): import('../store/slice_session').SessionState {
    return state?.[stateKey]?.session ?? {status: 'idle', participantCount: 0, micEnabled: false, camEnabled: false, screenShareEnabled: false, livekitConnected: false, screenSharePermitted: false, isHost: false, isRoomOwner: false, expanded: false, minimized: false, raiseHandsEnabled: false, reconnectAttempt: 0, audioBlocked: false};
}

export function selectMicEnabled(state: AnyState): boolean {
    return state?.[stateKey]?.session?.micEnabled === true;
}

export function selectCamEnabled(state: AnyState): boolean {
    return state?.[stateKey]?.session?.camEnabled === true;
}

export function selectScreenShareEnabled(state: AnyState): boolean {
    return state?.[stateKey]?.session?.screenShareEnabled === true;
}

export function selectLivekitConnected(state: AnyState): boolean {
    return state?.[stateKey]?.session?.livekitConnected === true;
}

export function selectScreenSharePermitted(state: AnyState): boolean {
    return state?.[stateKey]?.session?.screenSharePermitted === true;
}

export function selectRaiseHandsEnabled(state: AnyState): boolean {
    return state?.[stateKey]?.session?.raiseHandsEnabled === true;
}

export function selectChannelID(state: AnyState): string | undefined {
    return state?.[stateKey]?.session?.channelID as string | undefined;
}

export function selectRoomID(state: AnyState): string | undefined {
    return state?.[stateKey]?.session?.roomID as string | undefined;
}

export function selectAudioBlocked(state: AnyState): boolean {
    return state?.[stateKey]?.session?.audioBlocked === true;
}

export function selectReconnectAttempt(state: AnyState): number {
    return state?.[stateKey]?.session?.reconnectAttempt ?? 0;
}

export interface ReconnectState {

    // True while the session is held in reconnecting or an attempt is scheduled.
    active: boolean;
    attempt: number;
    maxAttempts: number;

    // When the next attempt is due; absent while an attempt is in flight.
    retryAt?: number;
}

export function selectReconnect(state: AnyState): ReconnectState {
    const session = selectSession(state);
    return {
        active: session.status === 'reconnecting' || session.reconnectAttempt > 0,
        attempt: session.reconnectAttempt,
        maxAttempts: REJOIN_MAX_ATTEMPTS,
        retryAt: session.reconnectRetryAt,
    };
}

export function selectReconnectFailed(state: AnyState): ReconnectFailure | null {
    return (state?.[stateKey]?.session?.reconnectFailed ?? null) as ReconnectFailure | null;
}

// Participants slice

export function selectParticipantOrder(state: AnyState): string[] {
    return state?.[stateKey]?.participants?.order ?? [];
}

export function selectParticipantsById(state: AnyState): Record<string, import('../store/slice_participants').ParticipantInfo> {
    return state?.[stateKey]?.participants?.byId ?? {};
}

// Tracks slice

export function selectTracksPerParticipant(state: AnyState): Record<string, import('../store/slice_tracks').ParticipantTracks> {
    return state?.[stateKey]?.tracks?.perParticipant ?? {};
}

export function selectActiveSpeakers(state: AnyState): string[] {
    return state?.[stateKey]?.tracks?.activeSpeakers ?? [];
}

// Per tile, so a speaker change re-renders only the tiles whose state flips.
export function selectIsSpeaking(state: AnyState, participantId: string): boolean {
    return selectActiveSpeakers(state).includes(participantId);
}

export function selectScreenSharerId(state: AnyState): string | undefined {
    const perParticipant = selectTracksPerParticipant(state);
    return selectParticipantOrder(state).find((id) => Boolean(perParticipant[id]?.screenTrackId));
}

// Waiting room slice

export function selectWaitingParticipants(state: AnyState): Array<import('../conference/signaling/conference_room').WaitingParticipant> {
    return state?.[stateKey]?.waitingRoom?.participants ?? [];
}

// Consent slice

const NO_CONSENT: ConsentSliceState = {features: [], given: false, promptOpen: false, shown: [], agreed: []};

export function selectConsent(state: AnyState): ConsentSliceState {
    return state?.[stateKey]?.consent ?? NO_CONSENT;
}

// While consent is pending the mic stays off; recording and streaming also hold back video.
export function selectMicBlockedByConsent(state: AnyState): boolean {
    return isConsentPending(selectConsent(state));
}

export function selectVideoBlockedByConsent(state: AnyState): boolean {
    const consent = selectConsent(state);
    return isConsentPending(consent) && capturesVideo(consent.features);
}

// Incoming calls slice

export function selectIncomingCallsByChannelID(state: AnyState): Record<string, IncomingCall> {
    return state?.[stateKey]?.incomingCalls?.byChannelID ?? {};
}

// Ringing calls, newest first; a later arrival wins a tie in the same millisecond.
export function selectRingingCalls(state: AnyState): IncomingCall[] {
    return Object.values(selectIncomingCallsByChannelID(state)).
        map((call, index) => ({call, index})).
        filter(({call}) => !call.dismissed).
        sort((a, b) => (b.call.receivedAt - a.call.receivedAt) || (b.index - a.index)).
        map(({call}) => call);
}

export interface RingingCallStackEntry {
    call: IncomingCall;
    deadlineAt: number;
    condensed: boolean;
}

const NO_RING_STACK: RingingCallStackEntry[] = [];
const ringStacks = new WeakMap<Record<string, IncomingCall>, RingingCallStackEntry[]>();

// The ring stack: the newest call shows full, older ringing calls condense behind it.
// Keyed by the slice reference: stable across unrelated actions, independent per store.
export function selectRingingCallStack(state: AnyState): RingingCallStackEntry[] {
    const byChannelID = selectIncomingCallsByChannelID(state);
    const cached = ringStacks.get(byChannelID);
    if (cached) {
        return cached;
    }
    const stack = selectRingingCalls(state).map((call, index) => ({
        call,
        deadlineAt: incomingCallDeadline(call),
        condensed: index > 0,
    }));
    const result = stack.length === 0 ? NO_RING_STACK : stack;
    ringStacks.set(byChannelID, result);
    return result;
}

export function selectRingingCall(state: AnyState): IncomingCall | null {
    return selectRingingCalls(state)[0] ?? null;
}

// The idle ring prompt or the switch prompt is up; a ring for the call being joined shows neither.
export function selectRingPromptShown(state: AnyState): boolean {
    const call = selectRingingCall(state);
    return call !== null && (selectSessionStatus(state) === 'idle' || call.channelID !== selectChannelID(state));
}

// Moderation and direct-call state

export function selectKickedFrom(state: AnyState): KickedFrom | null {
    return (state?.[stateKey]?.session?.kickedFrom ?? null) as KickedFrom | null;
}

// The kick that belongs to this meeting, while the meeting is still the same room.
export function selectKickedFromRoom(state: AnyState, channelID: string, roomID: string): KickedFrom | null {
    const kicked = selectKickedFrom(state);
    return kicked && kicked.channelID === channelID && kicked.roomID === roomID ? kicked : null;
}

export function selectOutgoingRingStartedAt(state: AnyState): number | undefined {
    return state?.[stateKey]?.session?.outgoingRingStartedAt as number | undefined;
}

export function selectOutgoingRingDeadlineAt(state: AnyState): number | undefined {
    const startedAt = selectOutgoingRingStartedAt(state);
    return startedAt === undefined ? undefined : startedAt + OUTGOING_CALL_RING_MS;
}

export function selectIsOutgoingCallRinging(state: AnyState): boolean {
    return selectSessionStatus(state) === 'connected' && selectOutgoingRingStartedAt(state) !== undefined;
}

// Names of the people a DM or GM call rings, derived from the channel's members.
export function selectOutgoingCallRecipientNames(state: AnyState): string[] {
    const channel = channelEntity(state, selectChannelID(state));
    if (!channel) {
        return [];
    }
    const me = selectCurrentUserId(state);
    if (channel.type === 'D') {
        const other = channel.name?.split('__').find((id) => id !== me);
        const name = other ? selectUserDisplayName(state, other) : undefined;
        return name ? [name] : [];
    }
    if (channel.type === 'G') {
        const members = state?.entities?.channels?.membersInChannel?.[channel.id ?? ''] ?? {};
        const names = Object.keys(members).
            filter((id) => id !== me).
            map((id) => selectUserDisplayName(state, id)).
            filter((name): name is string => Boolean(name));
        if (names.length > 0) {
            return names;
        }
        return channel.display_name ? [channel.display_name] : [];
    }
    return [];
}

export function selectDirectCallOutcome(state: AnyState): DirectCallOutcomeState | null {
    return (state?.[stateKey]?.session?.directCallOutcome ?? null) as DirectCallOutcomeState | null;
}

// OAuth slice

export function selectOAuthConnection(state: AnyState): import('../store/slice_oauth').OAuthConnection {
    return state?.[stateKey]?.oauth?.connection ?? 'unknown';
}

export function selectOAuthChanges(state: AnyState): number {
    return state?.[stateKey]?.oauth?.changes ?? 0;
}

export function selectConnectMethod(state: AnyState): import('../client/rest').ConnectMethod {
    return state?.[stateKey]?.oauth?.connectMethod ?? 'browser';
}

export function selectOAuthEmail(state: AnyState): string | undefined {
    return state?.[stateKey]?.oauth?.email;
}

// Device connect slice

export function selectDeviceConnectOpen(state: AnyState): boolean {
    return state?.[stateKey]?.deviceConnect?.open === true;
}

export function selectDeviceConnectEnded(state: AnyState): import('../store/slice_device_connect').DeviceConnectState['ended'] {
    return state?.[stateKey]?.deviceConnect?.ended ?? null;
}

export function selectDeviceConnectResyncs(state: AnyState): number {
    return state?.[stateKey]?.deviceConnect?.resyncs ?? 0;
}

// Notice slice

export function selectNotice(state: AnyState): import('../store/slice_notice').NoticeState {
    return state?.[stateKey]?.notice ?? {message: null, kind: 'error', seq: 0};
}

// Active meetings slice

export function selectActiveMeetingsByChannelID(state: AnyState): Record<string, import('../store/slice_active_meetings').ActiveMeeting> {
    return state?.[stateKey]?.activeMeetings?.byChannelID ?? {};
}

export function selectActiveMeetingChanges(state: AnyState, channelID: string): number {
    return state?.[stateKey]?.activeMeetings?.changes?.[channelID] ?? 0;
}

export function selectCurrentChannelActiveMeeting(state: AnyState): import('../store/slice_active_meetings').ActiveMeeting | undefined {
    const channelID = selectCurrentChannelId(state);
    return channelID ? selectActiveMeetingsByChannelID(state)[channelID] : undefined;
}

// Call button slice

export function selectCallEntry(state: AnyState): import('../store/slice_call_button').PendingCallEntry | undefined {
    return state?.[stateKey]?.callButton?.pending;
}

// Mattermost entities — not in the plugin slice, but commonly used alongside plugin selectors

export function selectCurrentUserId(state: AnyState): string | undefined {
    return state?.entities?.users?.currentUserId as string | undefined;
}

export function selectCurrentUserLocale(state: AnyState): string | undefined {
    const id = selectCurrentUserId(state);
    if (!id) {
        return undefined;
    }
    return state?.entities?.users?.profiles?.[id]?.locale as string | undefined;
}

export function selectCurrentChannelId(state: AnyState): string | undefined {
    return state?.entities?.channels?.currentChannelId as string | undefined;
}

interface ChannelEntity {
    id?: string;
    name?: string;
    type?: string;
    display_name?: string;
    delete_at?: number;
}

function channelEntity(state: AnyState, channelId: string | undefined): ChannelEntity | undefined {
    return channelId ? state?.entities?.channels?.channels?.[channelId] : undefined;
}

export function selectUserDisplayName(state: AnyState, userID: string): string | undefined {
    return displayNameOf(state?.entities?.users?.profiles?.[userID]);
}

export function selectChannel(state: AnyState, channelId: string | undefined): ChannelEntity | undefined {
    return channelEntity(state, channelId);
}

export function selectCurrentChannel(state: AnyState): ChannelEntity | undefined {
    return channelEntity(state, selectCurrentChannelId(state));
}

export function selectCurrentChannelType(state: AnyState): string | undefined {
    return channelEntity(state, selectCurrentChannelId(state))?.type;
}

export function selectSessionChannelType(state: AnyState): string | undefined {
    return channelEntity(state, selectChannelID(state))?.type;
}

export function selectSessionChannelDisplayName(state: AnyState): string | undefined {
    return channelEntity(state, selectChannelID(state))?.display_name;
}

export type CallBlockReason = 'archived' | 'deactivated_dm' | 'in_call';

// Direct channels are named "<userIdA>__<userIdB>"; a deactivated peer can neither take nor answer a call.
function isDMWithDeactivatedUser(state: AnyState, channel: ChannelEntity | undefined): boolean {
    if (channel?.type !== 'D' || !channel.name) {
        return false;
    }
    const me = selectCurrentUserId(state);
    const other = channel.name.split('__').find((id) => id !== me);
    return Boolean(other && ((state?.entities?.users?.profiles?.[other]?.delete_at ?? 0) > 0));
}

// Why the header call entry cannot start or join a call in channelID right now.
export function selectChannelCallBlock(state: AnyState, channelId: string): CallBlockReason | null {
    const channel = selectChannel(state, channelId);
    if ((channel?.delete_at ?? 0) > 0) {
        return 'archived';
    }
    if (isDMWithDeactivatedUser(state, channel)) {
        return 'deactivated_dm';
    }
    if (selectSessionStatus(state) === 'connected' && selectChannelID(state) === channelId) {
        return 'in_call';
    }
    return null;
}

export function selectCurrentChannelCallBlock(state: AnyState): CallBlockReason | null {
    const channelId = selectCurrentChannelId(state);
    return channelId ? selectChannelCallBlock(state, channelId) : null;
}
