import type React from 'react';
import {useSelector} from 'react-redux';

import {selectRingingCallStack, selectSession} from '../../util/selectors';
import {RingStack, useRingPrompt} from '../incoming_call_modal/ring_stack';

// Root component: the switch prompt shares the ring card stack above the call widget.
const SwitchCallModal: React.FC = () => {
    const session = useSelector(selectSession);
    const stack = useSelector(selectRingingCallStack);

    // A ring for the channel the session is joining is the call being accepted, not a switch offer.
    const calls = stack.map((entry) => entry.call).filter((call) => call.channelID !== session.channelID);
    const active = session.status !== 'idle';
    const {busyKey, onAccept, onDecline} = useRingPrompt('switch', calls, active);

    if (!active) {
        return null;
    }
    return (
        <RingStack
            variant='switch'
            calls={calls}
            busyKey={busyKey}
            onAccept={onAccept}
            onDecline={onDecline}
        />
    );
};

export default SwitchCallModal;
