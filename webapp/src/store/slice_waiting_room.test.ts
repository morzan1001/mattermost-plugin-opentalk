import {waitingRoomReducer, waitingRoomSet} from './slice_waiting_room';

describe('waitingRoomReducer', () => {
    it('starts empty', () => {
        expect(waitingRoomReducer(undefined, {type: '@@INIT'})).toEqual({participants: []});
    });

    it('replaces the list as a whole', () => {
        const one = waitingRoomReducer(undefined, waitingRoomSet([{id: 'g1', displayName: 'Guest One', joinedAt: 't'}]));
        expect(one.participants.map((p) => p.id)).toEqual(['g1']);
        expect(waitingRoomReducer(one, waitingRoomSet([])).participants).toEqual([]);
    });
});
