import {
    consentAgreed,
    consentDeclined,
    consentGiven,
    consentPromptOpened,
    consentReducer,
    consentRequired,
    consentReset,
    consentStateSet,
    isConsentPending,
    type ConsentSliceState,
} from './slice_consent';

import type {ConsentFeature} from '../conference/signaling/modules/consent';

const recording: ConsentFeature = {feature: 'recording'};
const subtitles: ConsentFeature = {feature: 'live_subtitles'};

function reduce(...actions: Array<{type: string}>): ConsentSliceState {
    return actions.reduce((s, a) => consentReducer(s, a), consentReducer(undefined, {type: '@@INIT'}));
}

describe('consentReducer', () => {
    it('starts with nothing to consent to', () => {
        const s = reduce();
        expect(s).toEqual({features: [], given: false, promptOpen: false, shown: [], agreed: []});
        expect(isConsentPending(s)).toBe(false);
    });

    it('prompts at join when a running feature lacks consent', () => {
        const s = reduce(consentStateSet({features: [recording], given: false}));
        expect(s.promptOpen).toBe(true);
        expect(s.shown).toEqual([recording]);
        expect(isConsentPending(s)).toBe(true);
    });

    it('does not prompt at join when another connection of ours already consented', () => {
        const s = reduce(consentStateSet({features: [recording], given: true}));
        expect(s.promptOpen).toBe(false);
        expect(isConsentPending(s)).toBe(false);
    });

    it('agreeing closes the prompt and remembers the shown set until the server confirms', () => {
        const s = reduce(consentStateSet({features: [recording], given: false}), consentAgreed());
        expect(s).toMatchObject({promptOpen: false, agreed: [recording], given: false});
        expect(reduce(consentStateSet({features: [recording], given: false}), consentAgreed(), consentGiven()).given).toBe(true);
    });

    it('re-prompts when a feature restarts and resets every consent', () => {
        const s = reduce(
            consentStateSet({features: [recording], given: false}),
            consentAgreed(),
            consentGiven(),
            consentRequired({features: [recording, subtitles], consentsReset: true}),
        );
        expect(s).toMatchObject({given: false, promptOpen: true, shown: [recording, subtitles]});
    });

    it('keeps consent when a feature stops and the rest was agreed to', () => {
        const s = reduce(
            consentStateSet({features: [recording, subtitles], given: false}),
            consentAgreed(),
            consentGiven(),
            consentRequired({features: [subtitles], consentsReset: false}),
        );
        expect(s).toMatchObject({features: [subtitles], given: true, promptOpen: false});
    });

    it('closes the prompt once no feature needs consent, keeping the given flag', () => {
        const s = reduce(
            consentStateSet({features: [recording], given: false}),
            consentRequired({features: [], consentsReset: false}),
        );
        expect(s).toMatchObject({features: [], promptOpen: false, given: false});
        expect(isConsentPending(s)).toBe(false);
    });

    it('prompts again when the server rejects a consent that did not cover the running set', () => {
        const s = reduce(
            consentStateSet({features: [recording], given: false}),
            consentAgreed(),
            consentRequired({features: [recording, subtitles], consentsReset: false}),
        );
        expect(s).toMatchObject({promptOpen: true, shown: [recording, subtitles]});
    });

    it('declining only closes the prompt; reopening shows the running set', () => {
        const declined = reduce(consentStateSet({features: [recording], given: false}), consentDeclined());
        expect(declined).toMatchObject({promptOpen: false, given: false});
        expect(isConsentPending(declined)).toBe(true);
        expect(consentReducer(declined, consentPromptOpened())).toMatchObject({promptOpen: true, shown: [recording]});
    });

    it('ignores a reopen request when nothing is pending', () => {
        const s = reduce(consentStateSet({features: [recording], given: true}));
        expect(consentReducer(s, consentPromptOpened())).toBe(s);
    });

    it('resets on leave', () => {
        expect(reduce(consentStateSet({features: [recording], given: false}), consentReset())).toEqual(reduce());
    });
});
