import {ConsentNamespace, capturesVideo, isFeatureSubset, type ConsentFeature} from './consent';

import {sentWireFrame} from '../../../test/sent_wire_frame';

const recording: ConsentFeature = {feature: 'recording'};
const subtitles: ConsentFeature = {feature: 'live_subtitles'};
const protocolPseudonymous: ConsentFeature = {feature: 'automatic_meeting_protocol', pseudonymous: true};
const protocolNamed: ConsentFeature = {feature: 'automatic_meeting_protocol', pseudonymous: false};

describe('consent module', () => {
    it('echoes the feature values unchanged on the wire', () => {
        expect(sentWireFrame(ConsentNamespace, 'consent', {features: [recording, protocolPseudonymous]})).toEqual({
            namespace: 'consent',
            payload: {action: 'consent', features: [{feature: 'recording'}, {feature: 'automatic_meeting_protocol', pseudonymous: true}]},
        });
    });

    it('compares feature sets regardless of order', () => {
        expect(isFeatureSubset([subtitles, recording], [recording, subtitles])).toBe(true);
        expect(isFeatureSubset([], [recording])).toBe(true);
        expect(isFeatureSubset([recording], [subtitles])).toBe(false);
    });

    it('treats the meeting protocol with other parameters as a different feature', () => {
        expect(isFeatureSubset([protocolNamed], [protocolPseudonymous])).toBe(false);
        expect(isFeatureSubset([protocolPseudonymous], [protocolPseudonymous, recording])).toBe(true);
    });

    it('marks only recording and streaming as capturing video', () => {
        expect(capturesVideo([subtitles, protocolNamed])).toBe(false);
        expect(capturesVideo([subtitles, {feature: 'streaming'}])).toBe(true);
        expect(capturesVideo([recording])).toBe(true);
    });
});
