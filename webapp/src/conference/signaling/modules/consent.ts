/*
 * SPDX-License-Identifier: EUPL-1.2
 * SPDX-FileCopyrightText: OpenTalk GmbH <mail@opentalk.eu>
 */

// Controller 3.0 only; 0.35 answers frames in this namespace with unknown_namespace.
export const ConsentNamespace = 'consent' as const;

export type ConsentFeature =
    | {feature: 'recording'}
    | {feature: 'streaming'}
    | {feature: 'live_subtitles'}
    | {feature: 'automatic_meeting_protocol'; pseudonymous: boolean};

export interface ConsentState {
    features: ConsentFeature[];
    consentGiven: boolean;
}

export interface ConsentRequired {
    features: ConsentFeature[];

    // True when a feature (re)started: every consent in the room was dropped.
    consentsReset: boolean;
}

export interface ConsentGiven {
    participantId: string;
}

// Equality includes parameters: a pseudonymous protocol is a different feature.
function sameFeature(a: ConsentFeature, b: ConsentFeature): boolean {
    if (a.feature === 'automatic_meeting_protocol' && b.feature === 'automatic_meeting_protocol') {
        return a.pseudonymous === b.pseudonymous;
    }
    return a.feature === b.feature;
}

// The server sends sets in its own order; compare as sets.
export function isFeatureSubset(features: ConsentFeature[], of: ConsentFeature[]): boolean {
    return features.every((f) => of.some((g) => sameFeature(f, g)));
}

// Recording and streaming capture video too; the other features process audio only.
export function capturesVideo(features: ConsentFeature[]): boolean {
    return features.some((f) => f.feature === 'recording' || f.feature === 'streaming');
}
