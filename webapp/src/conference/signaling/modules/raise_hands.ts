/*
 * SPDX-License-Identifier: EUPL-1.2
 * SPDX-FileCopyrightText: OpenTalk GmbH <mail@opentalk.eu>
 */

export const RaiseHandsNamespace = 'raise_hands' as const;

export type RaiseHandsCommand = 'raiseHand' | 'lowerHand' | 'enableRaiseHands' | 'disableRaiseHands' | 'resetRaisedHands';

// Own join data; `state` is set while the own hand is up (e.g. raised from another tab).
export interface RaiseHandsState {
    raiseHandsEnabled: boolean;
    state?: RaiseHandsPeerState;
}

// Peer data is present only while that peer's hand is up.
export interface RaiseHandsPeerState {
    raisedAt: string;
}

export interface RaiseHandsHandEvent {
    participant: string;
}

export interface RaiseHandsReset {
    issuedBy: string;
    participants: string[];
}
