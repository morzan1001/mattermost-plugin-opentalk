import {isFeatureSubset, type ConsentFeature} from '../conference/signaling/modules/consent';

const ACTION_TYPES = {
    STATE_SET: 'opentalk/consent/state_set',
    REQUIRED: 'opentalk/consent/required',
    PROMPT_OPENED: 'opentalk/consent/prompt_opened',
    AGREED: 'opentalk/consent/agreed',
    DECLINED: 'opentalk/consent/declined',
    GIVEN: 'opentalk/consent/given',
    RESET: 'opentalk/consent/reset',
} as const;

// Consent for recording, streaming and transcription features (controller 3.0).
export interface ConsentSliceState {

    // Running features that need consent; empty when none does.
    features: ConsentFeature[];
    given: boolean;
    promptOpen: boolean;

    // The set the prompt shows; agreeing consents to exactly this set.
    shown: ConsentFeature[];

    // Last set agreed to; a later set within it needs no new prompt.
    agreed: ConsentFeature[];
}

const initial: ConsentSliceState = {features: [], given: false, promptOpen: false, shown: [], agreed: []};

export function consentStateSet(payload: {features: ConsentFeature[]; given: boolean}) {
    return {type: ACTION_TYPES.STATE_SET, payload};
}
export function consentRequired(payload: {features: ConsentFeature[]; consentsReset: boolean}) {
    return {type: ACTION_TYPES.REQUIRED, payload};
}
export function consentPromptOpened() {
    return {type: ACTION_TYPES.PROMPT_OPENED};
}
export function consentAgreed() {
    return {type: ACTION_TYPES.AGREED};
}
export function consentDeclined() {
    return {type: ACTION_TYPES.DECLINED};
}
export function consentGiven() {
    return {type: ACTION_TYPES.GIVEN};
}
export function consentReset() {
    return {type: ACTION_TYPES.RESET};
}

export function isConsentPending(state: ConsentSliceState): boolean {
    return state.features.length > 0 && !state.given;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = {type: string; payload?: any};

export function consentReducer(state: ConsentSliceState = initial, action: AnyAction): ConsentSliceState {
    switch (action.type) {
    case ACTION_TYPES.STATE_SET: {
        const {features, given} = action.payload as {features: ConsentFeature[]; given: boolean};
        return {features, given, promptOpen: features.length > 0 && !given, shown: features, agreed: given ? features : []};
    }
    case ACTION_TYPES.REQUIRED: {
        const {features, consentsReset} = action.payload as {features: ConsentFeature[]; consentsReset: boolean};
        if (features.length === 0) {
            return {...state, features, promptOpen: false};
        }
        const given = consentsReset ? false : state.given;
        if (!consentsReset && given && isFeatureSubset(features, state.agreed)) {
            return {...state, features};
        }
        return {...state, features, given, promptOpen: true, shown: features};
    }
    case ACTION_TYPES.PROMPT_OPENED:
        return isConsentPending(state) ? {...state, promptOpen: true, shown: state.features} : state;
    case ACTION_TYPES.AGREED:
        return {...state, promptOpen: false, agreed: state.shown};
    case ACTION_TYPES.DECLINED:
        return {...state, promptOpen: false};
    case ACTION_TYPES.GIVEN:
        return {...state, given: true, promptOpen: false};
    case ACTION_TYPES.RESET:
        return initial;
    default:
        return state;
    }
}
