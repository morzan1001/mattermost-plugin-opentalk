import {act, render} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import AudioRenderer from './component';

import {PLUGIN_STATE_KEY} from '../../util/selectors';

const stateKey = PLUGIN_STATE_KEY;

const mockAttach = jest.fn();
const mockDetach = jest.fn();

jest.mock('../../conference/livekit/track_registry', () => {
    const {makeTrackRegistryMock} = require('../../test/track_registry_mock');
    return makeTrackRegistryMock((id: string) => ({attach: mockAttach, detach: mockDetach, sid: id}));
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore(state: any) {
    return createStore(() => ({[stateKey]: state}));
}

beforeEach(() => {
    mockAttach.mockReset();
    mockDetach.mockReset();
});

describe('AudioRenderer', () => {
    it('renders nothing when session not connected', () => {
        const store = makeStore({
            session: {status: 'idle'},
            tracks: {perParticipant: {}, activeSpeakers: []},
        });
        const {container} = render(
            <Provider store={store}>
                <AudioRenderer/>
            </Provider>,
        );
        expect(container.querySelectorAll('audio').length).toBe(0);
    });

    it("plays a shared tab's audio next to the sharer's microphone", () => {
        const store = makeStore({
            session: {status: 'connected'},
            tracks: {
                perParticipant: {
                    p1: {audioTrackId: 'mic-1', screenAudioTrackId: 'tab-1', screenTrackId: 's1'},
                },
                activeSpeakers: [],
            },
        });
        const {container} = render(
            <Provider store={store}>
                <AudioRenderer/>
            </Provider>,
        );
        expect(container.querySelectorAll('audio').length).toBe(2);
    });

    it('renders one <audio> per audio track when connected', () => {
        const store = makeStore({
            session: {status: 'connected'},
            tracks: {
                perParticipant: {
                    p1: {audioTrackId: 'a1'},
                    p2: {audioTrackId: 'a2', videoTrackId: 'v2'},
                    p3: {videoTrackId: 'v3'},
                },
                activeSpeakers: [],
            },
        });
        const {container} = render(
            <Provider store={store}>
                <AudioRenderer/>
            </Provider>,
        );
        expect(container.querySelectorAll('audio').length).toBe(2);
    });

    it('attaches each track to its <audio> element', () => {
        const store = makeStore({
            session: {status: 'connected'},
            tracks: {perParticipant: {p1: {audioTrackId: 'a1'}}, activeSpeakers: []},
        });
        render(
            <Provider store={store}>
                <AudioRenderer/>
            </Provider>,
        );
        expect(mockAttach).toHaveBeenCalled();
    });

    it('keeps every audio track attached when an unrelated track changes', () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let state: any = {
            session: {status: 'connected'},
            tracks: {perParticipant: {p1: {audioTrackId: 'a1'}}, activeSpeakers: []},
        };
        const store = createStore((_s: unknown, action: {type: string}) => {
            if (action.type === 'test/camera-on') {
                state = {...state, tracks: {...state.tracks, perParticipant: {p1: {audioTrackId: 'a1'}, p2: {videoTrackId: 'v2'}}}};
            }
            return {[stateKey]: state};
        });
        render(
            <Provider store={store}>
                <AudioRenderer/>
            </Provider>,
        );
        expect(mockAttach).toHaveBeenCalledTimes(1);

        act(() => {
            store.dispatch({type: 'test/camera-on'});
        });

        expect(mockDetach).not.toHaveBeenCalled();
        expect(mockAttach).toHaveBeenCalledTimes(1);
    });

    it('reports blocked autoplay to the session', async () => {
        const play = jest.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('NotAllowedError'));
        const dispatched: Array<{type: string}> = [];
        const store = createStore((_s: unknown, action: {type: string}) => {
            dispatched.push(action);
            return {[stateKey]: {session: {status: 'connected'}, tracks: {perParticipant: {p1: {audioTrackId: 'a1'}}, activeSpeakers: []}}};
        });
        try {
            render(
                <Provider store={store}>
                    <AudioRenderer/>
                </Provider>,
            );
            await act(async () => {
                await Promise.resolve();
            });
        } finally {
            play.mockRestore();
        }

        expect(dispatched).toContainEqual({type: 'opentalk/session/set_audio_blocked', payload: {value: true}});
    });
});
