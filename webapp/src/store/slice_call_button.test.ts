import {callButtonReducer, callEntryStarted, callEntryFinished} from './slice_call_button';

describe('callButtonReducer', () => {
    it('starts empty', () => {
        expect(callButtonReducer(undefined, {type: '@@INIT'})).toEqual({});
    });

    it('records the header request while it is in flight', () => {
        const state = callButtonReducer(undefined, callEntryStarted({channelID: 'ch-1', joining: false}));
        expect(state.pending).toEqual({channelID: 'ch-1', joining: false});
    });

    it('clears the pending request on finish', () => {
        let state = callButtonReducer(undefined, callEntryStarted({channelID: 'ch-1', joining: true}));
        state = callButtonReducer(state, callEntryFinished());
        expect(state.pending).toBeUndefined();
    });

    it('is a no-op for finish without a pending request', () => {
        const initial = callButtonReducer(undefined, {type: '@@INIT'});
        expect(callButtonReducer(initial, callEntryFinished())).toBe(initial);
    });
});
