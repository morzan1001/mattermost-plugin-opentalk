import {readFileSync} from 'fs';
import {resolve} from 'path';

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

import {ControlsBar, type ControlsBarProps} from './component';

import {toggleMic, toggleCam, toggleScreenShare, raiseLocalHand, lowerLocalHand, muteAll} from '../../conference/controller';
import {setExpanded} from '../../store/slice_session';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

const stateKey = PLUGIN_STATE_KEY;

// A joined call with working media unless a test says otherwise.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore(session: any = {}, extra: any = {}, locale?: string) {
    const entities = locale ? {users: {currentUserId: 'me', profiles: {me: {locale}}}} : {};
    return createStore(() => ({
        entities,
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
function renderBar(store: any, props: Partial<ControlsBarProps> = {}) {
    return render(
        <Provider store={store}>
            <ControlsBar
                onLeave={jest.fn()}
                onMinimize={jest.fn()}
                {...props}
            />
        </Provider>,
    );
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('ControlsBar', () => {
    it('renders 6 buttons and 1 divider when showExpand=false', () => {
        renderBar(makeStore());
        expect(screen.getAllByRole('button')).toHaveLength(6);
        expect(document.querySelectorAll('.ot-controls-bar__divider')).toHaveLength(1);
    });

    it('renders 7 buttons when showExpand=true', () => {
        renderBar(makeStore(), {showExpand: true});
        expect(screen.getAllByRole('button')).toHaveLength(7);
    });

    it('uses compass glyphs with reset spacing and hidden decoration', () => {
        renderBar(makeStore());
        const glyph = (testId: string) => screen.getByTestId(testId).querySelector('i');

        expect(glyph('controls-mic')).toHaveClass('icon', 'icon-microphone-off', 'icon-20', 'icon--no-spacing');
        expect(glyph('controls-cam')).toHaveClass('icon-video-off-outline');
        expect(glyph('controls-screen')).toHaveClass('icon-monitor-share');
        expect(glyph('controls-hand')).toHaveClass('icon-hand-right-outline');
        expect(glyph('controls-minimize')).toHaveClass('icon-arrow-collapse');
        expect(glyph('controls-leave')).toHaveClass('icon-phone-hangup');
        for (const button of screen.getAllByRole('button')) {
            const icon = button.querySelector('i');
            if (icon) {
                expect(icon).toHaveAttribute('aria-hidden', 'true');
            }
        }
    });

    it('switches to the active compass glyphs and active style for toggled controls', () => {
        const store = makeStore(
            {micEnabled: true, camEnabled: true, screenShareEnabled: true},
            {participants: {byId: {me: {id: 'me', displayName: 'Me', handRaised: true}}, order: ['me']}},
        );
        renderBar(store, {showExpand: true});

        expect(screen.getByTestId('controls-mic').querySelector('i')).toHaveClass('icon-microphone');
        expect(screen.getByTestId('controls-cam').querySelector('i')).toHaveClass('icon-video-outline');
        expect(screen.getByTestId('controls-screen').querySelector('i')).toHaveClass('icon-monitor-off');
        expect(screen.getByTestId('controls-hand').querySelector('i')).toHaveClass('icon-hand-right');
        expect(screen.getByTestId('controls-expand').querySelector('i')).toHaveClass('icon-arrow-expand');
        for (const id of ['controls-mic', 'controls-cam', 'controls-screen', 'controls-hand']) {
            expect(screen.getByTestId(id)).toHaveClass('ot-control--active');
            expect(screen.getByTestId(id)).toHaveAttribute('data-active', 'true');
        }
    });

    it('applies the tone and compact classes and scales the icons', () => {
        const first = renderBar(makeStore(), {tone: 'widget'});
        expect(document.querySelector('.ot-controls-bar')).toHaveClass('ot-controls-bar--widget', 'ot-controls-bar--compact');
        expect(screen.getByTestId('controls-mic').querySelector('i')).toHaveClass('icon-16');
        first.unmount();

        const second = renderBar(makeStore(), {tone: 'widget', compact: false});
        expect(document.querySelector('.ot-controls-bar')).toHaveClass('ot-controls-bar--widget');
        expect(document.querySelector('.ot-controls-bar')).not.toHaveClass('ot-controls-bar--compact');
        expect(screen.getByTestId('controls-mic').querySelector('i')).toHaveClass('icon-20');
        second.unmount();

        renderBar(makeStore());
        expect(document.querySelector('.ot-controls-bar')).toHaveClass('ot-controls-bar--expanded');
    });

    it('shows the control label in a tooltip on focus instead of a native title', () => {
        renderBar(makeStore());
        const mic = screen.getByTestId('controls-mic');
        expect(mic).not.toHaveAttribute('title');
        expect(mic).toHaveAttribute('aria-label', 'Unmute microphone');

        fireEvent.focus(mic);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Unmute microphone');

        fireEvent.blur(mic);
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it('renders shortcut hints passed by the expanded view', () => {
        renderBar(makeStore(), {shortcuts: {mic: {default: ['Ctrl', 'Shift', 'Space'], mac: ['Cmd', 'Shift', 'Space']}}});
        fireEvent.focus(screen.getByTestId('controls-mic'));
        expect(screen.getByRole('tooltip')).toHaveTextContent('Ctrl');
        expect(screen.getByRole('tooltip')).toHaveTextContent('Space');
    });

    it('clicking Mic calls toggleMic', () => {
        renderBar(makeStore({micEnabled: false}));
        fireEvent.click(screen.getByTestId('controls-mic'));
        expect(toggleMic).toHaveBeenCalled();
    });

    it('clicking Cam and Screen calls their toggles', () => {
        renderBar(makeStore());
        fireEvent.click(screen.getByTestId('controls-cam'));
        fireEvent.click(screen.getByTestId('controls-screen'));
        expect(toggleCam).toHaveBeenCalled();
        expect(toggleScreenShare).toHaveBeenCalled();
    });

    it('toggles the raised hand through the hand control', () => {
        renderBar(makeStore());
        fireEvent.click(screen.getByTestId('controls-hand'));
        expect(raiseLocalHand).toHaveBeenCalled();
    });

    it('still lets a raised hand be lowered when the room turned raising hands off', () => {
        const store = makeStore({raiseHandsEnabled: false}, {participants: {byId: {me: {id: 'me', displayName: 'Me', handRaised: true}}, order: ['me']}});
        renderBar(store);
        fireEvent.click(screen.getByTestId('controls-hand'));
        expect(lowerLocalHand).toHaveBeenCalled();
    });

    it('clicking Leave calls the onLeave prop', () => {
        const onLeave = jest.fn();
        renderBar(makeStore({isHost: false}), {onLeave});
        fireEvent.click(screen.getByTestId('controls-leave'));
        expect(onLeave).toHaveBeenCalled();
    });

    it('does not render the mute-all button for a non-host', () => {
        renderBar(makeStore({isHost: false}));
        expect(screen.queryByTestId('controls-mute-all')).not.toBeInTheDocument();
    });

    it('renders the mute-all button for a host and calls muteAll on click', () => {
        renderBar(makeStore({isHost: true}));
        const button = screen.getByTestId('controls-mute-all');
        fireEvent.click(button);
        expect(muteAll).toHaveBeenCalled();

        // The two mic controls must stay distinguishable by label and glyph.
        expect(button).toHaveAttribute('aria-label', 'Mute everyone else');
        expect(button.querySelector('svg circle')).not.toBeNull();
        expect(screen.getByTestId('controls-mic')).toHaveAttribute('aria-label', 'Unmute microphone');
    });

    it('labels the hangup button with the end option only for the room owner', () => {
        const {unmount} = renderBar(makeStore({isHost: true, isRoomOwner: true}));
        expect(screen.getByTestId('controls-leave')).toHaveAttribute('aria-label', 'Leave or end call');
        unmount();

        renderBar(makeStore({isHost: true, isRoomOwner: false}));
        expect(screen.getByTestId('controls-leave')).toHaveAttribute('aria-label', 'Leave call');
    });

    it('uses the localized leave label override and expanded/widget collapse labels', () => {
        renderBar(makeStore({isRoomOwner: true}), {leaveLabel: 'Anruf verlassen', tone: 'widget'});
        expect(screen.getByTestId('controls-leave')).toHaveAttribute('aria-label', 'Anruf verlassen');
        expect(screen.getByTestId('controls-minimize')).toHaveAttribute('aria-label', 'Minimize');
    });

    it('labels the collapse control "Exit expanded view" on the expanded surface', () => {
        const onMinimize = jest.fn();
        renderBar(makeStore(), {onMinimize, tone: 'expanded'});
        const minimize = screen.getByTestId('controls-minimize');
        expect(minimize).toHaveAttribute('aria-label', 'Exit expanded view');
        fireEvent.click(minimize);
        expect(onMinimize).toHaveBeenCalled();
    });

    it('labels the expand control "Expand view" and opens the expanded view', () => {
        const store = makeStore();
        const dispatch = jest.spyOn(store, 'dispatch');
        renderBar(store, {showExpand: true, tone: 'widget'});
        const expand = screen.getByTestId('controls-expand');
        expect(expand).toHaveAttribute('aria-label', 'Expand view');
        fireEvent.click(expand);
        expect(dispatch).toHaveBeenCalledWith(setExpanded(true));
    });

    it('uses German labels for the copy rows', () => {
        renderBar(makeStore({isRoomOwner: true}, {}, 'de'), {showExpand: true, tone: 'widget'});
        expect(screen.getByTestId('controls-expand')).toHaveAttribute('aria-label', 'Ansicht erweitern');
        expect(screen.getByTestId('controls-minimize')).toHaveAttribute('aria-label', 'Minimieren');
        expect(screen.getByTestId('controls-leave')).toHaveAttribute('aria-label', 'Anruf verlassen oder beenden');
    });

    it('disables the media buttons and says why while there is no media connection', () => {
        renderBar(makeStore({livekitConnected: false}));

        for (const id of ['controls-mic', 'controls-cam', 'controls-screen']) {
            const button = screen.getByTestId(id);
            expect(button).toBeDisabled();
            expect(button).toHaveAttribute('aria-label', expect.stringContaining('No media connection'));
            fireEvent.click(button);
        }
        expect(toggleMic).not.toHaveBeenCalled();
        expect(toggleCam).not.toHaveBeenCalled();
        expect(toggleScreenShare).not.toHaveBeenCalled();
    });

    it('keeps hand raise and mute-all usable without a media connection', () => {
        renderBar(makeStore({livekitConnected: false, isHost: true}));

        const hand = screen.getByTestId('controls-hand');
        expect(hand).toBeEnabled();
        expect(hand).toHaveAttribute('aria-label', 'Raise hand');
        fireEvent.click(hand);
        expect(raiseLocalHand).toHaveBeenCalled();

        const muteAllButton = screen.getByTestId('controls-mute-all');
        expect(muteAllButton).toBeEnabled();
        expect(muteAllButton).toHaveAttribute('aria-label', 'Mute everyone else');
        fireEvent.click(muteAllButton);
        expect(muteAll).toHaveBeenCalled();
    });

    it('disables screen share until a moderator grants it, with the reason in the accessible name', () => {
        renderBar(makeStore({screenSharePermitted: false}));
        const button = screen.getByTestId('controls-screen');
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('aria-label', 'Share screen. Screen sharing needs a moderator’s permission');
        expect(button).not.toHaveClass('ot-control--blocked');
    });

    it('keeps a running screen share stoppable after the permission is revoked', () => {
        renderBar(makeStore({screenSharePermitted: false, screenShareEnabled: true}));
        const button = screen.getByTestId('controls-screen');
        expect(button).toBeEnabled();
        expect(button).toHaveAttribute('aria-label', 'Stop screen share');
        fireEvent.click(button);
        expect(toggleScreenShare).toHaveBeenCalled();
    });

    it('disables raising a hand while the room has it turned off', () => {
        renderBar(makeStore({raiseHandsEnabled: false}));
        const button = screen.getByTestId('controls-hand');
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('aria-label', 'Raise hand. Raising hands is turned off in this call');
        fireEvent.click(button);
        expect(raiseLocalHand).not.toHaveBeenCalled();
    });

    it('exposes the busy/reconnecting state explicitly: media disabled with reason, no expand/minimize/mute-all, leave kept', () => {
        const onLeave = jest.fn();
        renderBar(makeStore({isHost: true}), {
            busy: true,
            busyReason: 'Reconnecting (2/5)…',
            leaveLabel: 'Leave call',
            showExpand: true,
            tone: 'widget',
            onLeave,
        });

        for (const id of ['controls-mic', 'controls-cam', 'controls-screen', 'controls-hand']) {
            const button = screen.getByTestId(id);
            expect(button).toBeDisabled();
            expect(button).toHaveAttribute('aria-label', expect.stringContaining('Reconnecting (2/5)…'));
        }
        expect(screen.queryByTestId('controls-minimize')).not.toBeInTheDocument();
        expect(screen.queryByTestId('controls-expand')).not.toBeInTheDocument();
        expect(screen.queryByTestId('controls-mute-all')).not.toBeInTheDocument();

        const leave = screen.getByTestId('controls-leave');
        expect(leave).toBeEnabled();
        expect(leave).toHaveAttribute('aria-label', 'Leave call');
        fireEvent.click(leave);
        expect(onLeave).toHaveBeenCalled();
    });

    it('leaves consent-blocked media clickable with a visible badge and the consent reason', () => {
        renderBar(makeStore({}, {consent: {features: [{feature: 'recording'}], given: false, promptOpen: false, shown: [], agreed: []}}));

        const mic = screen.getByTestId('controls-mic');
        expect(mic).toBeEnabled();
        expect(mic).toHaveClass('ot-control--blocked');
        expect(mic).toHaveAttribute('aria-label', 'Unmute microphone. Consent required. Click to review');
        expect(mic.querySelector('.ot-control__badge')).toHaveTextContent('!');
        expect(mic.querySelector('.ot-control__badge')).toHaveAttribute('aria-hidden', 'true');

        const cam = screen.getByTestId('controls-cam');
        expect(cam).toHaveClass('ot-control--blocked');
        expect(cam.querySelector('.ot-control__badge')).toBeInTheDocument();

        fireEvent.click(mic);
        expect(toggleMic).toHaveBeenCalled();
    });

    it('shows the consent hint in the tooltip of a blocked control', () => {
        renderBar(makeStore({}, {consent: {features: [{feature: 'recording'}], given: false, promptOpen: false, shown: [], agreed: []}}));
        fireEvent.focus(screen.getByTestId('controls-mic'));
        const tooltip = screen.getByRole('tooltip');
        expect(tooltip).toHaveTextContent('Unmute microphone');
        expect(tooltip).toHaveTextContent('Consent required. Click to review');
    });

    it('blocks only the mic for audio-only consent features', () => {
        renderBar(makeStore({}, {consent: {features: [{feature: 'live_subtitles'}], given: false, promptOpen: false, shown: [], agreed: []}}));
        expect(screen.getByTestId('controls-mic')).toHaveClass('ot-control--blocked');
        expect(screen.getByTestId('controls-screen')).not.toHaveClass('ot-control--blocked');
        expect(screen.getByTestId('controls-cam')).toHaveAttribute('aria-label', 'Turn on camera');
    });

    it('keeps the hangup button in the destructive accent class with an enabled test id', () => {
        renderBar(makeStore());
        expect(screen.getByTestId('controls-leave')).toHaveClass('ot-control--danger');
    });

    it('keeps the expanded hang-up control in the danger style at rest', () => {
        const css = readFileSync(resolve(__dirname, 'component.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
        expect(css).toContain('.ot-controls-bar--expanded .ot-control:not(.ot-control--danger) { background-color: rgba(var(--button-color-rgb), 0.08); }');
        expect(css).toContain('.ot-control--danger, .ot-control--danger:hover:not(:disabled) { background-color: var(--ot-accent-danger-bg); color: var(--ot-accent-danger-fg); }');
    });
});
