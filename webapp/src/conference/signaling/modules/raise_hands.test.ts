import {RaiseHandsNamespace} from './raise_hands';

import {sentWireFrame} from '../../../test/sent_wire_frame';

describe('raise_hands module', () => {
    it.each([
        ['raiseHand', 'raise_hand'],
        ['lowerHand', 'lower_hand'],
        ['enableRaiseHands', 'enable_raise_hands'],
        ['disableRaiseHands', 'disable_raise_hands'],
        ['resetRaisedHands', 'reset_raised_hands'],
    ])('serializes %s into its own namespace', (action, wireAction) => {
        expect(sentWireFrame(RaiseHandsNamespace, action, {})).toEqual({namespace: 'raise_hands', payload: {action: wireAction}});
    });

    it('serializes a targeted reset', () => {
        expect(sentWireFrame(RaiseHandsNamespace, 'resetRaisedHands', {target: 'p1'})).toEqual({
            namespace: 'raise_hands',
            payload: {action: 'reset_raised_hands', target: 'p1'},
        });
    });
});
