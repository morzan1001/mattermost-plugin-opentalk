import type React from 'react';
import {useSelector} from 'react-redux';

import {RingStack, useRingPrompt} from './ring_stack';

import {selectRingingCallStack, selectSessionStatus} from '../../util/selectors';

// Root component: a non-blocking card stack in the bottom-left corner, never a modal.
const IncomingCallModal: React.FC = () => {
    const sessionStatus = useSelector(selectSessionStatus);
    const stack = useSelector(selectRingingCallStack);
    const calls = stack.map((entry) => entry.call);
    const active = sessionStatus === 'idle';
    const {busyKey, onAccept, onDecline} = useRingPrompt('ring', calls, active);

    if (!active) {
        return null;
    }
    return (
        <RingStack
            variant='ring'
            calls={calls}
            busyKey={busyKey}
            onAccept={onAccept}
            onDecline={onDecline}
        />
    );
};

export default IncomingCallModal;
