import {ModerationNamespace} from './moderation';

import {sentWireFrame} from '../../../test/sent_wire_frame';

describe('moderation module', () => {
    it.each([
        ['kick', {target: 'p1'}, {action: 'kick', target: 'p1'}],
        ['ban', {target: 'p1'}, {action: 'ban', target: 'p1'}],
        ['accept', {target: 'p1'}, {action: 'accept', target: 'p1'}],
        ['mute', {participants: ['p1', 'p2']}, {action: 'mute', participants: ['p1', 'p2']}],
        ['updateRole', {participantId: 'p1', newRole: 'moderator'}, {action: 'update_role', participant_id: 'p1', new_role: 'moderator'}],
        ['changeWaitingRoomState', {newState: 'disabled'}, {action: 'change_waiting_room_state', new_state: 'disabled'}],
        ['debrief', {kickScope: 'all'}, {action: 'debrief', kick_scope: 'all'}],
    ])('serializes %s with snake_case keys and verbatim values', (action, payload, wirePayload) => {
        expect(sentWireFrame(ModerationNamespace, action, payload, 3)).toEqual({namespace: 'moderation', transaction_id: 3, payload: wirePayload});
    });
});
