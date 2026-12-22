import {render, screen, fireEvent} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({
    toggleMic: jest.fn().mockResolvedValue(undefined),
    toggleCam: jest.fn().mockResolvedValue(undefined),
    toggleScreenShare: jest.fn().mockResolvedValue(undefined),
    leaveActiveConference: jest.fn().mockResolvedValue(undefined),
    raiseLocalHand: jest.fn(),
    lowerLocalHand: jest.fn(),
    muteAll: jest.fn(),
}));

import {ControlsBar} from './component';

import {toggleMic, toggleCam, toggleScreenShare, raiseLocalHand, lowerLocalHand, muteAll} from '../../conference/controller';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

const stateKey = PLUGIN_STATE_KEY;

// A joined call with working media unless a test says otherwise.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore(session: any = {}, extra: any = {}) {
    return createStore(() => ({
        [stateKey]: {
            session: {
                micEnabled: false,
                camEnabled: false,
                screenShareEnabled: false,
                isHost: false,
                livekitConnected: true,
                screenSharePermitted: true,
                raiseHandsEnabled: true,
                localParticipantId: 'me',
                ...session,
            },
            participants: {byId: {}, order: []},
            ...extra,
        },
    }));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function renderBar(store: any) {
    return render(
        <Provider store={store}>
            <ControlsBar
                showExpand={false}
                onLeave={jest.fn()}
                onMinimize={jest.fn()}
            />
        </Provider>,
    );
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('ControlsBar', () => {
    it('renders 6 buttons and 1 divider when showExpand=false', () => {
        const store = makeStore();
        render(
            <Provider store={store}>
                <ControlsBar
                    showExpand={false}
                    onLeave={jest.fn()}
                    onMinimize={jest.fn()}
                />
            </Provider>,
        );

        // Mic, Cam, Screen, Hand, Minimize, Leave = 6 buttons
        const buttons = screen.getAllByRole('button');
        expect(buttons).toHaveLength(6);
    });

    it('renders 7 buttons and 1 divider when showExpand=true', () => {
        const store = makeStore();
        render(
            <Provider store={store}>
                <ControlsBar
                    showExpand={true}
                    onLeave={jest.fn()}
                    onMinimize={jest.fn()}
                />
            </Provider>,
        );

        // Mic, Cam, Screen, Hand, Minimize, Expand, Leave = 7 buttons
        const buttons = screen.getAllByRole('button');
        expect(buttons).toHaveLength(7);
    });

    it('uses compass glyphs with reset spacing and hidden decoration', () => {
        renderBar(makeStore());
        const glyph = (testId: string) => screen.getByTestId(testId).querySelector('i');

        expect(glyph('controls-mic')).toHaveClass('icon', 'icon-microphone-off', 'icon-16', 'icon--no-spacing');
        expect(glyph('controls-cam')).toHaveClass('icon-video-off-outline');
        expect(glyph('controls-screen')).toHaveClass('icon-monitor-share');
        expect(glyph('controls-hand')).toHaveClass('icon-hand-right-outline');
        expect(screen.getByTitle('Minimize').querySelector('i')).toHaveClass('icon-arrow-collapse');
        expect(screen.getByTitle('Leave meeting').querySelector('i')).toHaveClass('icon-phone-hangup');
        for (const button of screen.getAllByRole('button')) {
            expect(button.querySelector('i')).toHaveAttribute('aria-hidden', 'true');
        }
    });

    it('switches to the active compass glyphs for toggled controls', () => {
        const store = makeStore(
            {micEnabled: true, camEnabled: true, screenShareEnabled: true},
            {participants: {byId: {me: {id: 'me', displayName: 'Me', handRaised: true}}, order: ['me']}},
        );
        render(
            <Provider store={store}>
                <ControlsBar
                    showExpand={true}
                    onLeave={jest.fn()}
                    onMinimize={jest.fn()}
                />
            </Provider>,
        );

        expect(screen.getByTestId('controls-mic').querySelector('i')).toHaveClass('icon-microphone');
        expect(screen.getByTestId('controls-cam').querySelector('i')).toHaveClass('icon-video-outline');
        expect(screen.getByTestId('controls-screen').querySelector('i')).toHaveClass('icon-monitor-off');
        expect(screen.getByTestId('controls-hand').querySelector('i')).toHaveClass('icon-hand-right');
        expect(screen.getByTitle('Full screen').querySelector('i')).toHaveClass('icon-arrow-expand');
    });

    it('clicking Mic calls toggleMic', () => {
        const store = makeStore({micEnabled: false});
        render(
            <Provider store={store}>
                <ControlsBar
                    showExpand={false}
                    onLeave={jest.fn()}
                    onMinimize={jest.fn()}
                />
            </Provider>,
        );
        fireEvent.click(screen.getByTitle('Unmute microphone'));
        expect(toggleMic).toHaveBeenCalled();
    });

    it('clicking Leave calls the onLeave prop', () => {
        const onLeave = jest.fn();
        const store = makeStore({isHost: false});
        render(
            <Provider store={store}>
                <ControlsBar
                    showExpand={false}
                    onLeave={onLeave}
                    onMinimize={jest.fn()}
                />
            </Provider>,
        );
        fireEvent.click(screen.getByTitle('Leave meeting'));
        expect(onLeave).toHaveBeenCalled();
    });

    it('does not render the mute-all button for a non-host', () => {
        const store = makeStore({isHost: false});
        render(
            <Provider store={store}>
                <ControlsBar
                    showExpand={false}
                    onLeave={jest.fn()}
                    onMinimize={jest.fn()}
                />
            </Provider>,
        );
        expect(screen.queryByTestId('controls-mute-all')).not.toBeInTheDocument();
    });

    it('renders the mute-all button for a host and calls muteAll on click', () => {
        const store = makeStore({isHost: true});
        render(
            <Provider store={store}>
                <ControlsBar
                    showExpand={false}
                    onLeave={jest.fn()}
                    onMinimize={jest.fn()}
                />
            </Provider>,
        );
        const button = screen.getByTestId('controls-mute-all');
        fireEvent.click(button);
        expect(muteAll).toHaveBeenCalled();

        // The two mic controls must stay distinguishable by label and glyph.
        expect(button).toHaveAttribute('title', 'Mute everyone else');
        expect(button.querySelector('svg circle')).not.toBeNull();
        expect(screen.getByTitle('Unmute microphone')).toBeInTheDocument();
    });

    it('labels the hangup button with the end option only for the room owner', () => {
        const owner = makeStore({isHost: true, isRoomOwner: true});
        const {unmount} = render(
            <Provider store={owner}>
                <ControlsBar
                    showExpand={false}
                    onLeave={jest.fn()}
                    onMinimize={jest.fn()}
                />
            </Provider>,
        );
        expect(screen.getByTitle('Leave / End meeting')).toBeInTheDocument();
        unmount();

        const promotedModerator = makeStore({isHost: true, isRoomOwner: false});
        render(
            <Provider store={promotedModerator}>
                <ControlsBar
                    showExpand={false}
                    onLeave={jest.fn()}
                    onMinimize={jest.fn()}
                />
            </Provider>,
        );
        expect(screen.getByTitle('Leave meeting')).toBeInTheDocument();
    });

    it('clicking Minimize calls the onMinimize prop', () => {
        const onMinimize = jest.fn();
        const store = makeStore();
        render(
            <Provider store={store}>
                <ControlsBar
                    showExpand={false}
                    onLeave={jest.fn()}
                    onMinimize={onMinimize}
                />
            </Provider>,
        );
        fireEvent.click(screen.getByTitle('Minimize'));
        expect(onMinimize).toHaveBeenCalled();
    });

    it('disables the media buttons and says why while there is no media connection', () => {
        renderBar(makeStore({livekitConnected: false}));

        for (const id of ['controls-mic', 'controls-cam', 'controls-screen']) {
            const button = screen.getByTestId(id);
            expect(button).toBeDisabled();
            expect(button).toHaveAttribute('title', 'No media connection');
            fireEvent.click(button);
        }
        expect(toggleMic).not.toHaveBeenCalled();
        expect(toggleCam).not.toHaveBeenCalled();
        expect(toggleScreenShare).not.toHaveBeenCalled();
    });

    it('disables screen share until a moderator grants it', () => {
        renderBar(makeStore({screenSharePermitted: false}));
        const button = screen.getByTestId('controls-screen');
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('title', 'Screen sharing needs a moderator’s permission');
    });

    it('keeps a running screen share stoppable after the permission is revoked', () => {
        renderBar(makeStore({screenSharePermitted: false, screenShareEnabled: true}));
        const button = screen.getByTestId('controls-screen');
        expect(button).toBeEnabled();
        fireEvent.click(button);
        expect(toggleScreenShare).toHaveBeenCalled();
    });

    it('disables raising a hand while the room has it turned off', () => {
        renderBar(makeStore({raiseHandsEnabled: false}));
        const button = screen.getByTestId('controls-hand');
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('title', 'Raising hands is turned off in this meeting');
        fireEvent.click(button);
        expect(raiseLocalHand).not.toHaveBeenCalled();
    });

    it('still lets a raised hand be lowered', () => {
        const store = makeStore({raiseHandsEnabled: false}, {participants: {byId: {me: {id: 'me', displayName: 'Me', handRaised: true}}, order: ['me']}});
        renderBar(store);
        fireEvent.click(screen.getByTestId('controls-hand'));
        expect(lowerLocalHand).toHaveBeenCalled();
    });

    it('leaves consent-blocked media clickable so the click can reopen the prompt', () => {
        renderBar(makeStore({}, {consent: {features: [{feature: 'recording'}], given: false, promptOpen: false, shown: [], agreed: []}}));

        const mic = screen.getByTestId('controls-mic');
        expect(mic).toBeEnabled();
        expect(mic).toHaveAttribute('title', 'Consent required: click to review');
        expect(screen.getByTestId('controls-cam')).toHaveAttribute('title', 'Consent required: click to review');
        fireEvent.click(mic);
        expect(toggleMic).toHaveBeenCalled();
    });

    it('blocks only the mic for audio-only consent features', () => {
        renderBar(makeStore({}, {consent: {features: [{feature: 'live_subtitles'}], given: false, promptOpen: false, shown: [], agreed: []}}));
        expect(screen.getByTestId('controls-mic')).toHaveAttribute('title', 'Consent required: click to review');
        expect(screen.getByTestId('controls-cam')).toHaveAttribute('title', 'Turn on camera');
    });
});
