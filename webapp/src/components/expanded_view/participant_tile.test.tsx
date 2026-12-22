import {render, screen, fireEvent} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import {ParticipantTile} from './participant_tile';

import * as trackRegistry from '../../conference/livekit/track_registry';
import {setPinnedParticipant} from '../../store/slice_session';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

const stateKey = PLUGIN_STATE_KEY;

const mockAttach = jest.fn();
const mockDetach = jest.fn();

jest.mock('../../conference/livekit/track_registry', () => {
    const {makeTrackRegistryMock} = require('../../test/track_registry_mock');
    return makeTrackRegistryMock((id: string) => ({attach: mockAttach, detach: mockDetach, sid: id}));
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StoreOpts = {participants?: any; tracks?: any; session?: any};

function makeStore({participants = {}, tracks = {}, session = {}}: StoreOpts = {}) {
    return createStore(() => ({
        [stateKey]: {
            session: {isHost: false, localParticipantId: 'me', ...session},
            participants: {byId: {}, order: [], ...participants},
            tracks: {perParticipant: {}, ...tracks},
        },
    }));
}

beforeEach(() => {
    mockAttach.mockReset();
    mockDetach.mockReset();
    (trackRegistry.get as jest.Mock).mockImplementation((id: string) => ({
        attach: mockAttach,
        detach: mockDetach,
        sid: id,
    }));
});

describe('ParticipantTile', () => {
    it('renders initials when no track for participant', () => {
        const store = makeStore({
            participants: {byId: {p1: {id: 'p1', displayName: 'Alice Bob'}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p1'
                    width={128}
                    height={72}
                />
            </Provider>,
        );

        // "Alice Bob" -> "AB"
        expect(screen.getByText('AB')).toBeInTheDocument();
        expect(screen.queryByTestId('participant-tile-video-p1')).not.toBeInTheDocument();
    });

    it('renders <video> element when tracks.perParticipant[id].videoTrackId is set AND registry has the track', () => {
        const store = makeStore({
            participants: {byId: {p2: {id: 'p2', displayName: 'Bob Smith'}}},
            tracks: {perParticipant: {p2: {videoTrackId: 'track-p2'}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p2'
                    width={128}
                    height={72}
                />
            </Provider>,
        );
        expect(screen.getByTestId('participant-tile-video-p2')).toBeInTheDocument();
    });

    it('shows initials for a camera the participant muted but still publishes', () => {
        const store = makeStore({
            participants: {byId: {p2: {id: 'p2', displayName: 'Bob Smith', cameraOff: true}}},
            tracks: {perParticipant: {p2: {videoTrackId: 'track-p2'}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p2'
                    width={128}
                    height={72}
                />
            </Provider>,
        );
        expect(screen.queryByTestId('participant-tile-video-p2')).not.toBeInTheDocument();
        expect(screen.getByText('BS')).toBeInTheDocument();
    });

    it('keeps showing a screen share while the sharer has their camera off', () => {
        const store = makeStore({
            participants: {byId: {p2: {id: 'p2', displayName: 'Bob Smith', cameraOff: true}}},
            tracks: {perParticipant: {p2: {videoTrackId: 'track-p2', screenTrackId: 'screen-p2'}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p2'
                    overrideTrackId='screen-p2'
                    width={128}
                    height={72}
                />
            </Provider>,
        );
        expect(screen.getByTestId('participant-tile-video-p2')).toBeInTheDocument();
    });

    it('falls back to initials if registry does not have the track for that id', () => {
        (trackRegistry.get as jest.Mock).mockImplementation(() => undefined);

        const store = makeStore({
            participants: {byId: {p3: {id: 'p3', displayName: 'Carol Dave'}}},
            tracks: {perParticipant: {p3: {videoTrackId: 'missing-track'}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p3'
                    width={128}
                    height={72}
                />
            </Provider>,
        );

        // "Carol Dave" -> "CD"
        expect(screen.getByText('CD')).toBeInTheDocument();
        expect(screen.queryByTestId('participant-tile-video-p3')).not.toBeInTheDocument();
    });

    it('uses overrideTrackId when given, ignoring the slice videoTrackId', () => {
        // slice has 'slice-track-p4', override points to 'override-track-p4'
        const store = makeStore({
            participants: {byId: {p4: {id: 'p4', displayName: 'Dave Eve'}}},
            tracks: {perParticipant: {p4: {videoTrackId: 'slice-track-p4'}}},
        });

        // Make registry return a track for the override id but not slice id
        (trackRegistry.get as jest.Mock).mockImplementation((id: string) => {
            if (id === 'override-track-p4') {
                return {attach: mockAttach, detach: mockDetach, sid: id};
            }
            return undefined;
        });

        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p4'
                    overrideTrackId='override-track-p4'
                    width={128}
                    height={72}
                />
            </Provider>,
        );

        // Should render video using override track
        expect(screen.getByTestId('participant-tile-video-p4')).toBeInTheDocument();
    });

    it('applies the speaking outline to an active speaker', () => {
        const store = makeStore({
            participants: {byId: {p5: {id: 'p5', displayName: 'Eve Frank'}}},
            tracks: {activeSpeakers: ['p5']},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p5'
                    width={128}
                    height={72}
                />
            </Provider>,
        );
        const tile = screen.getByTestId('participant-tile-p5');
        expect(tile).toHaveAttribute('data-speaking', 'true');
    });

    it('does not apply the speaking outline to anyone else', () => {
        const store = makeStore({
            participants: {byId: {p6: {id: 'p6', displayName: 'Frank Grace'}}},
            tracks: {activeSpeakers: ['someone-else']},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p6'
                    width={128}
                    height={72}
                />
            </Provider>,
        );
        const tile = screen.getByTestId('participant-tile-p6');
        expect(tile).not.toHaveAttribute('data-speaking');
    });

    it('shows a crown badge when role is moderator', () => {
        const store = makeStore({
            participants: {byId: {p7: {id: 'p7', displayName: 'Grace Hill', role: 'moderator'}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p7'
                    width={128}
                    height={72}
                />
            </Provider>,
        );
        expect(screen.getByTestId('participant-tile-moderator-p7')).toBeInTheDocument();
    });

    it('renders muted, hand and moderator badges as compass glyphs', () => {
        const store = makeStore({
            participants: {byId: {p7: {id: 'p7', displayName: 'Grace Hill', muted: true, handRaised: true, role: 'moderator'}}},
        });
        const {container} = render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p7'
                    width={128}
                    height={72}
                />
            </Provider>,
        );

        const muted = screen.getByTestId('participant-tile-muted-p7').querySelector('i');
        expect(muted).toHaveClass('icon', 'icon-microphone-off', 'icon-16', 'icon--no-spacing');
        expect(muted).toHaveAttribute('aria-hidden', 'true');
        expect(container.querySelector('i.icon-hand-right')).not.toBeNull();
        expect(screen.getByTestId('participant-tile-moderator-p7').querySelector('i')).toHaveClass('icon-crown-outline');
    });

    it('shows a crown badge when isHost is true, regardless of role', () => {
        const store = makeStore({
            participants: {byId: {p8: {id: 'p8', displayName: 'Hank Irving', isHost: true}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p8'
                    width={128}
                    height={72}
                />
            </Provider>,
        );
        expect(screen.getByTestId('participant-tile-moderator-p8')).toBeInTheDocument();
    });

    it('does not show a crown badge for a plain participant', () => {
        const store = makeStore({
            participants: {byId: {p9: {id: 'p9', displayName: 'Ivy Jones', role: 'user'}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p9'
                    width={128}
                    height={72}
                />
            </Provider>,
        );
        expect(screen.queryByTestId('participant-tile-moderator-p9')).not.toBeInTheDocument();
    });

    it('mounts the participant menu trigger for a host viewing a remote tile', () => {
        const store = makeStore({
            participants: {byId: {p10: {id: 'p10', displayName: 'Jack Kelly'}}},
            session: {isHost: true, localParticipantId: 'me'},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p10'
                    width={128}
                    height={72}
                />
            </Provider>,
        );
        expect(screen.getByTestId('participant-menu-trigger-p10')).toBeInTheDocument();
    });

    it('does not mount the participant menu trigger for a non-host viewer', () => {
        const store = makeStore({
            participants: {byId: {p11: {id: 'p11', displayName: 'Kim Lee'}}},
            session: {isHost: false, localParticipantId: 'me'},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p11'
                    width={128}
                    height={72}
                />
            </Provider>,
        );
        expect(screen.queryByTestId('participant-menu-trigger-p11')).not.toBeInTheDocument();
    });

    it('renders the compass pin glyph and the local pin-off fallback', () => {
        const unpinned = makeStore({participants: {byId: {p1: {id: 'p1', displayName: 'Anna'}}, order: ['p1']}});
        const {unmount} = render(
            <Provider store={unpinned}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        expect(screen.getByTestId('participant-tile-pin-p1').querySelector('i')).toHaveClass('icon', 'icon-pin', 'icon-12');
        unmount();

        const pinned = makeStore({
            participants: {byId: {p1: {id: 'p1', displayName: 'Anna'}}, order: ['p1']},
            session: {pinnedParticipantId: 'p1'},
        });
        render(
            <Provider store={pinned}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        const button = screen.getByTestId('participant-tile-pin-p1');
        expect(button.querySelector('i')).toBeNull();
        expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
        expect(button.querySelector('svg')).toHaveAttribute('width', '14.4');
    });

    it('pins an unpinned participant', () => {
        const store = makeStore({participants: {byId: {p1: {id: 'p1', displayName: 'Anna'}}, order: ['p1']}});
        store.dispatch = jest.fn();
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        fireEvent.click(screen.getByTestId('participant-tile-pin-p1'));
        expect(store.dispatch).toHaveBeenCalledWith(setPinnedParticipant('p1'));
    });

    it('unpins the participant that is currently pinned', () => {
        const store = makeStore({
            participants: {byId: {p1: {id: 'p1', displayName: 'Anna'}}, order: ['p1']},
            session: {pinnedParticipantId: 'p1'},
        });
        store.dispatch = jest.fn();
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        fireEvent.click(screen.getByTestId('participant-tile-pin-p1'));
        expect(store.dispatch).toHaveBeenCalledWith(setPinnedParticipant(null));
    });

    it('exposes the participant states and name as a labelled group', () => {
        const store = makeStore({
            participants: {byId: {p1: {id: 'p1', displayName: 'Anna', muted: true, handRaised: true, role: 'moderator'}}},
            tracks: {activeSpeakers: ['p1']},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        const tile = screen.getByTestId('participant-tile-p1');
        expect(tile).toHaveAttribute('role', 'group');
        expect(tile).toHaveAttribute('aria-label', 'Anna: muted, hand raised, moderator, speaking');
        expect(tile).toHaveClass('ot-stage-tile', 'ot-stage-tile--speaking');
    });

    it('gives the hand badge its own test id and keeps badges and initials decorative', () => {
        const store = makeStore({
            participants: {byId: {p1: {id: 'p1', displayName: 'Anna', muted: true, handRaised: true, role: 'moderator'}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        const hand = screen.getByTestId('participant-tile-hand-p1');
        expect(hand).toHaveClass('ot-stage-tile__badge', 'ot-stage-tile__badge--hand');
        expect(hand).toHaveAttribute('aria-hidden', 'true');
        expect(hand.querySelector('i')).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getByText('AN')).toHaveAttribute('aria-hidden', 'true');
        for (const id of ['muted', 'hand', 'moderator']) {
            expect(screen.getByTestId(`participant-tile-${id}-p1`)).toHaveAttribute('aria-hidden', 'true');
        }
    });

    it('always renders the participant name, visually hidden until shown', () => {
        const store = makeStore({
            participants: {byId: {p1: {id: 'p1', displayName: 'Anna Adams'}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        const label = screen.getByTestId('participant-tile-label-p1');
        expect(label).toHaveTextContent('Anna Adams');
        expect(label).toHaveClass('ot-sr-only');

        fireEvent.pointerEnter(screen.getByTestId('participant-tile-p1'));
        expect(label).toHaveClass('ot-stage-tile__label');
        expect(label).not.toHaveClass('ot-sr-only');
    });

    it('shows the name label while muted without hovering', () => {
        const store = makeStore({
            participants: {byId: {p1: {id: 'p1', displayName: 'Anna Adams', muted: true}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        expect(screen.getByTestId('participant-tile-label-p1')).toHaveClass('ot-stage-tile__label');
    });

    it('names the pin toggle after the participant and shows a tooltip instead of title', () => {
        const store = makeStore({participants: {byId: {p1: {id: 'p1', displayName: 'Anna'}}, order: ['p1']}});
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        const pin = screen.getByTestId('participant-tile-pin-p1');
        expect(pin).toHaveAttribute('aria-label', 'Pin for me: Anna');
        expect(pin).toHaveAttribute('aria-pressed', 'false');
        expect(pin).not.toHaveAttribute('title');
        expect(pin).toHaveClass('ot-stage-tile__control', 'ot-stage-tile__control--pin');

        fireEvent.focus(pin);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Pin for me');
    });

    it('keeps the pin and pin-off buttons on the same control class', () => {
        const unpinned = makeStore({participants: {byId: {p1: {id: 'p1', displayName: 'Anna'}}}});
        const {unmount} = render(
            <Provider store={unpinned}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        expect(screen.getByTestId('participant-tile-pin-p1')).toHaveClass('ot-stage-tile__control', 'ot-stage-tile__control--pin');
        unmount();

        const pinned = makeStore({
            participants: {byId: {p1: {id: 'p1', displayName: 'Anna'}}},
            session: {pinnedParticipantId: 'p1'},
        });
        render(
            <Provider store={pinned}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        const pin = screen.getByTestId('participant-tile-pin-p1');
        expect(pin).toHaveClass('ot-stage-tile__control', 'ot-stage-tile__control--pin', 'ot-stage-tile__control--active');
        expect(pin).toHaveAttribute('aria-label', 'Unpin: Anna');
        expect(pin).toHaveAttribute('aria-pressed', 'true');
    });

    it('contains a screen share and covers camera tiles', () => {
        const store = makeStore({
            participants: {byId: {p1: {id: 'p1', displayName: 'Anna'}, p2: {id: 'p2', displayName: 'Bob'}}},
            tracks: {perParticipant: {p1: {videoTrackId: 'cam-1'}, p2: {videoTrackId: 'cam-2', screenTrackId: 'screen-2'}}},
        });
        render(
            <Provider store={store}>
                <ParticipantTile
                    participantId='p1'
                    width={320}
                    height={180}
                />
                <ParticipantTile
                    participantId='p2'
                    overrideTrackId='screen-2'
                    width={320}
                    height={180}
                />
            </Provider>,
        );
        const camera = screen.getByTestId('participant-tile-video-p1');
        expect(camera).toHaveStyle({objectFit: 'cover'});
        expect(camera).not.toHaveClass('ot-stage-tile__video--contain');

        const share = screen.getByTestId('participant-tile-video-p2');
        expect(share).toHaveStyle({objectFit: 'contain', width: '100%', height: '100%'});
        expect(share).toHaveClass('ot-stage-tile__video--contain');
    });
});
