import {combineReducers} from 'redux';

import {activeMeetingsReducer} from './slice_active_meetings';
import {callButtonReducer} from './slice_call_button';
import {consentReducer} from './slice_consent';
import {deviceConnectReducer} from './slice_device_connect';
import {incomingCallsReducer} from './slice_incoming_calls';
import {noticeReducer} from './slice_notice';
import {oauthReducer} from './slice_oauth';
import {participantsReducer} from './slice_participants';
import {sessionReducer} from './slice_session';
import {tracksReducer} from './slice_tracks';
import {waitingRoomReducer} from './slice_waiting_room';

export default combineReducers({
    activeMeetings: activeMeetingsReducer,
    callButton: callButtonReducer,
    consent: consentReducer,
    deviceConnect: deviceConnectReducer,
    incomingCalls: incomingCallsReducer,
    notice: noticeReducer,
    oauth: oauthReducer,
    participants: participantsReducer,
    session: sessionReducer,
    tracks: tracksReducer,
    waitingRoom: waitingRoomReducer,
});
