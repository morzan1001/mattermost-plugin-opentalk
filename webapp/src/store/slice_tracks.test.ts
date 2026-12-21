import {tracksReducer, trackSubscribed, trackUnsubscribed, activeSpeakersChanged, tracksReset} from './slice_tracks';

describe('tracksReducer', () => {
    it('starts empty', () => {
        expect(tracksReducer(undefined, {type: '@@INIT'})).toEqual({perParticipant: {}, activeSpeakers: []});
    });
    it('adds an audio track for a participant', () => {
        const next = tracksReducer(undefined, trackSubscribed({participantId: 'p1', kind: 'audio', trackId: 't1'}));
        expect(next.perParticipant.p1).toEqual({audioTrackId: 't1'});
    });
    it('adds video alongside existing audio', () => {
        let s = tracksReducer(undefined, trackSubscribed({participantId: 'p1', kind: 'audio', trackId: 'a1'}));
        s = tracksReducer(s, trackSubscribed({participantId: 'p1', kind: 'video', trackId: 'v1'}));
        expect(s.perParticipant.p1).toEqual({audioTrackId: 'a1', videoTrackId: 'v1'});
    });
    it('removes a single track but keeps the other', () => {
        let s = tracksReducer(undefined, trackSubscribed({participantId: 'p1', kind: 'audio', trackId: 'a1'}));
        s = tracksReducer(s, trackSubscribed({participantId: 'p1', kind: 'video', trackId: 'v1'}));
        s = tracksReducer(s, trackUnsubscribed({participantId: 'p1', kind: 'video', trackId: 'v1'}));
        expect(s.perParticipant.p1).toEqual({audioTrackId: 'a1'});
    });
    it('keeps a replacement track when the unsubscribe of its predecessor arrives late', () => {
        let s = tracksReducer(undefined, trackSubscribed({participantId: 'p1', kind: 'video', trackId: 'v-old'}));
        s = tracksReducer(s, trackSubscribed({participantId: 'p1', kind: 'video', trackId: 'v-new'}));
        s = tracksReducer(s, trackUnsubscribed({participantId: 'p1', kind: 'video', trackId: 'v-old'}));
        expect(s.perParticipant.p1).toEqual({videoTrackId: 'v-new'});
    });
    it('keeps shared-tab audio apart from the microphone', () => {
        let s = tracksReducer(undefined, trackSubscribed({participantId: 'p1', kind: 'audio', trackId: 'mic'}));
        s = tracksReducer(s, trackSubscribed({participantId: 'p1', kind: 'screen_audio', trackId: 'tab'}));
        expect(s.perParticipant.p1).toEqual({audioTrackId: 'mic', screenAudioTrackId: 'tab'});

        s = tracksReducer(s, trackUnsubscribed({participantId: 'p1', kind: 'screen_audio', trackId: 'tab'}));
        expect(s.perParticipant.p1).toEqual({audioTrackId: 'mic'});
    });
    it('removes the participant entry when last track goes', () => {
        let s = tracksReducer(undefined, trackSubscribed({participantId: 'p1', kind: 'audio', trackId: 'a1'}));
        s = tracksReducer(s, trackUnsubscribed({participantId: 'p1', kind: 'audio', trackId: 'a1'}));
        expect(s.perParticipant).toEqual({});
    });
    it('keeps the state when LiveKit repeats the same speaker list', () => {
        const s = tracksReducer(undefined, activeSpeakersChanged({speakers: ['p1', 'p2']}));
        expect(tracksReducer(s, activeSpeakersChanged({speakers: ['p1', 'p2']}))).toBe(s);
        expect(tracksReducer(s, activeSpeakersChanged({speakers: ['p2', 'p1']})).activeSpeakers).toEqual(['p2', 'p1']);
    });

    it('updates activeSpeakers', () => {
        const s = tracksReducer(undefined, activeSpeakersChanged({speakers: ['p1', 'p2']}));
        expect(s.activeSpeakers).toEqual(['p1', 'p2']);
    });
    it('resets state', () => {
        let s = tracksReducer(undefined, trackSubscribed({participantId: 'p1', kind: 'audio', trackId: 'a1'}));
        s = tracksReducer(s, tracksReset());
        expect(s).toEqual({perParticipant: {}, activeSpeakers: []});
    });
});
