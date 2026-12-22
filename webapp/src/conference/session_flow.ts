import type {Action, Store} from 'redux';

import {directCallOutcomeNotice, endedNotice} from './notices';
import {clearFailedOfferForRoom, rejoinTarget} from './rejoin';
import type {EndReason} from './signaling/conference_room';

import {noticeSet} from '../store/slice_notice';
import {
    OUTGOING_CALL_RING_MS,
    directCallOutcomeSet,
    kickedFromRoom,
    outgoingRingEnded,
    outgoingRingStarted,
    type DirectCallOutcomeState,
    type MeetingEndedOutcome,
} from '../store/slice_session';
import {
    selectChannelID,
    selectRoomID,
    selectSession,
    selectSessionChannelType,
    selectUserDisplayName,
} from '../util/selectors';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStore = Store<any, Action>;

function isDirect(type: string | undefined): boolean {
    return type === 'D' || type === 'G';
}

function isUnansweredDirectCall(state: unknown): boolean {
    const session = selectSession(state);
    return isDirect(selectSessionChannelType(state)) && session.status === 'connected' && session.participantCount <= 1;
}

// ── DM/GM calling state ──────────────────────────────────────────────────

let ringTimer: ReturnType<typeof setTimeout> | undefined;

export function clearOutgoingRing(): void {
    if (ringTimer !== undefined) {
        clearTimeout(ringTimer);
        ringTimer = undefined;
    }
}

// The host of a DM/GM call rings its recipients while connected alone, for at most OUTGOING_CALL_RING_MS.
export function syncOutgoingRing(store: AnyStore): void {
    clearOutgoingRing();
    const state = store.getState();
    const session = selectSession(state);
    const remaining = session.joinedAt === undefined ? 0 : (session.joinedAt + OUTGOING_CALL_RING_MS) - Date.now();
    const ringing = session.status === 'connected' && session.isRoomOwner && session.participantCount <= 1 && isDirect(selectSessionChannelType(state));
    if (!ringing || session.joinedAt === undefined || remaining <= 0) {
        store.dispatch(outgoingRingEnded());
        return;
    }
    store.dispatch(outgoingRingStarted({startedAt: session.joinedAt}));
    ringTimer = setTimeout(() => {
        ringTimer = undefined;
        store.dispatch(outgoingRingEnded());
    }, remaining);
}

// ── Server-side end of the call ───────────────────────────────────────────

interface ClosedRoom {
    channelID: string;
    roomID: string;
    unansweredDirect: boolean;
}

let lastClosed: ClosedRoom | undefined;

export interface TerminalClose {
    reason: EndReason;
    channelID: string;
    roomID: string;
    initiatedEnd: boolean;
}

// State and notices a terminal server-side close leaves behind after the session tears down.
// The initiator's own end shows no second notice; a kicked user gets the state that keeps the toast honest.
export function terminalCloseActions(store: AnyStore, close: TerminalClose): Action[] {
    lastClosed = {channelID: close.channelID, roomID: close.roomID, unansweredDirect: isUnansweredDirectCall(store.getState())};
    if (close.initiatedEnd) {
        return [];
    }
    const actions: Action[] = [];
    if (close.reason === 'kicked') {
        actions.push(kickedFromRoom({channelID: close.channelID, roomID: close.roomID, at: Date.now()}));
    }
    actions.push(noticeSet(endedNotice(close.reason)));
    return actions;
}

// Names the declined/no-answer outcome when a DM/GM call ended with nobody joined, using what the active
// session or the just-closed room knows about it.
function outcomeForRoom(state: unknown, roomID: string, ended: MeetingEndedOutcome | undefined): DirectCallOutcomeState | null {
    if (!ended?.outcome) {
        return null;
    }
    const active = selectRoomID(state) === roomID && isUnansweredDirectCall(state);
    const closed = lastClosed?.roomID === roomID && lastClosed.unansweredDirect;
    if (!active && !closed) {
        return null;
    }
    const channelID = active ? selectChannelID(state) : lastClosed?.channelID;
    if (!channelID) {
        return null;
    }
    return {channelID, roomID, outcome: ended.outcome, declinedUserIDs: ended.declinedUserIDs};
}

// The server's meeting_ended for roomID: leaves the call when the user is still in it and reports a
// declined or unanswered DM/GM outcome the in-band close could not name.
export function leaveEndedMeetingFlow(
    store: AnyStore,
    roomID: string,
    ended: MeetingEndedOutcome | undefined,
    initiatedEnd: boolean,
    leave: () => void,
): void {
    clearFailedOfferForRoom(store, roomID);
    const activeRoom = rejoinTarget()?.roomID ?? selectRoomID(store.getState());
    const outcome = initiatedEnd ? null : outcomeForRoom(store.getState(), roomID, ended);
    if (activeRoom === roomID && !initiatedEnd) {
        leave();
    }
    if (outcome) {
        const names = (ended?.declinedUserIDs ?? []).
            map((id) => selectUserDisplayName(store.getState(), id)).
            filter((name): name is string => Boolean(name));
        store.dispatch(directCallOutcomeSet(outcome));
        store.dispatch(noticeSet(directCallOutcomeNotice(outcome.outcome, names)));
        if (lastClosed?.roomID === roomID) {
            lastClosed = undefined;
        }
    }
}

export function resetSessionFlow(): void {
    clearOutgoingRing();
    lastClosed = undefined;
}
