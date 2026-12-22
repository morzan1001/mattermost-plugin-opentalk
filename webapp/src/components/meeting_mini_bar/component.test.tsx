import {act, render, screen, fireEvent} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({
    leaveActiveConference: jest.fn().mockResolvedValue(undefined),
    endActiveMeeting: jest.fn().mockResolvedValue(undefined),
    toggleMic: jest.fn().mockResolvedValue(undefined),
    toggleCam: jest.fn().mockResolvedValue(undefined),
    toggleScreenShare: jest.fn().mockResolvedValue(undefined),
}));

import MeetingMiniBar from './component';

import {leaveActiveConference, endActiveMeeting, toggleMic, toggleCam, toggleScreenShare} from '../../conference/controller';

// Connected sessions have working media unless a test says otherwise.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore(session: any) {
    return createStore(() => ({
        'plugins-com.github.morzan1001.mattermost-plugin-opentalk': {
            session: {livekitConnected: true, screenSharePermitted: true, raiseHandsEnabled: true, ...session},
            participants: {byId: {}, order: []},
            tracks: {perParticipant: {}},
        },
    }));
}

beforeEach(() => {
    (leaveActiveConference as jest.Mock).mockClear();
    (endActiveMeeting as jest.Mock).mockClear();
    (toggleMic as jest.Mock).mockClear();
    (toggleCam as jest.Mock).mockClear();
    (toggleScreenShare as jest.Mock).mockClear();
});

describe('MeetingMiniBar', () => {
    it('renders nothing when idle', () => {
        const {container} = render(
            <Provider store={makeStore({status: 'idle', participantCount: 0})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(container).toBeEmptyDOMElement();
    });

    it('renders connecting state', () => {
        render(
            <Provider store={makeStore({status: 'connecting', participantCount: 0})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(screen.getByText(/Connecting/)).toBeInTheDocument();
    });

    it('lets the user cancel a join that does not complete', () => {
        render(
            <Provider store={makeStore({status: 'connecting', participantCount: 0})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        fireEvent.click(screen.getByLabelText('Cancel joining'));
        expect(leaveActiveConference).toHaveBeenCalledTimes(1);
    });

    it('renders the waiting room with a way out', () => {
        render(
            <Provider store={makeStore({status: 'waiting', participantCount: 0})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(screen.getByTestId('mini-bar-waiting')).toHaveTextContent('Waiting for a moderator to let you in');
        expect(screen.queryByTitle('Mute microphone')).not.toBeInTheDocument();

        const leave = screen.getByRole('button', {name: 'Leave the waiting room'});
        expect(leave.querySelector('i')).toHaveClass('icon', 'icon-phone-hangup', 'icon-16', 'icon--no-spacing');
        fireEvent.click(leave);
        expect(leaveActiveConference).toHaveBeenCalled();
    });

    it('renders connected with mic/cam/screen/leave buttons', () => {
        render(
            <Provider store={makeStore({status: 'connected', participantCount: 3, micEnabled: true, camEnabled: false, screenShareEnabled: false})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(screen.getByText(/3/)).toBeInTheDocument();
        expect(screen.getByTitle('Mute microphone')).toBeInTheDocument();
        expect(screen.getByTitle('Turn on camera')).toBeInTheDocument();
        expect(screen.getByTitle('Share screen')).toBeInTheDocument();
        expect(screen.getByRole('button', {name: /Leave meeting/})).toBeInTheDocument();
    });

    // The resize handle grows the box rightward from a left anchor, so the
    // widget must stay positioned by left/bottom whatever its default corner.
    it('positions the widget by left/bottom, never by top or right', () => {
        const {container} = render(
            <Provider store={makeStore({status: 'connected', participantCount: 1, micEnabled: false, camEnabled: false, screenShareEnabled: false})}>
                <MeetingMiniBar/>
            </Provider>,
        );

        const bar = container.querySelector('.opentalk-mini-bar') as HTMLElement;
        expect(bar).not.toBeNull();
        expect(bar.style.left).not.toBe('');
        expect(bar.style.bottom).not.toBe('');
        expect(bar.style.top).toBe('');
        expect(bar.style.right).toBe('');
    });

    it('sizes the widget to the controls row and follows its width changes', () => {
        let rowWidth = 400;
        const scrollWidth = jest.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(() => rowWidth);
        let notifyResize = () => {};
        class FakeResizeObserver {
            constructor(callback: () => void) {
                notifyResize = callback;
            }
            observe() {}
            disconnect() {}
        }
        const stubResizeObserver = globalThis.ResizeObserver;
        globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;

        try {
            const {container} = render(
                <Provider store={makeStore({status: 'connected', participantCount: 1, micEnabled: false, camEnabled: false, screenShareEnabled: false})}>
                    <MeetingMiniBar/>
                </Provider>,
            );
            const bar = container.querySelector('.opentalk-mini-bar') as HTMLElement;
            expect(bar.style.width).toBe('400px');

            rowWidth = 460;
            act(() => notifyResize());
            expect(bar.style.width).toBe('460px');

            // Observer callbacks run before paint; outside act, as in a browser, the new
            // width must be committed by the time the callback returns.
            const actEnvironment = globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean};
            actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
            try {
                rowWidth = 520;
                notifyResize();
                expect(bar.style.width).toBe('520px');
            } finally {
                actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
            }
        } finally {
            globalThis.ResizeObserver = stubResizeObserver;
            scrollWidth.mockRestore();
        }
    });

    it('keeps the minimized button above the page and clear of the App Bar, naming the meeting', () => {
        render(
            <Provider store={makeStore({status: 'connected', participantCount: 3, minimized: true})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        const restore = screen.getByRole('button', {name: 'Restore OpenTalk meeting (3 participants)'});
        expect(restore).toHaveClass('ot-z-widget');
        expect(restore.style.right).toBe('60px');
    });

    it('counts a single participant in the singular', () => {
        const {unmount} = render(
            <Provider store={makeStore({status: 'connected', participantCount: 1})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(screen.getByText('1 participant')).toBeInTheDocument();
        unmount();

        render(
            <Provider store={makeStore({status: 'connected', participantCount: 1, minimized: true})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(screen.getByRole('button', {name: 'Restore OpenTalk meeting (1 participant)'})).toBeInTheDocument();
    });

    it('clicking mic button calls toggleMic', () => {
        render(
            <Provider store={makeStore({status: 'connected', participantCount: 1, micEnabled: false, camEnabled: false, screenShareEnabled: false})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        fireEvent.click(screen.getByTitle('Unmute microphone'));
        expect(toggleMic).toHaveBeenCalled();
    });

    it('clicking cam button calls toggleCam', () => {
        render(
            <Provider store={makeStore({status: 'connected', participantCount: 1, micEnabled: false, camEnabled: false, screenShareEnabled: false})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        fireEvent.click(screen.getByTitle('Turn on camera'));
        expect(toggleCam).toHaveBeenCalled();
    });

    it('clicking screen-share button calls toggleScreenShare', () => {
        render(
            <Provider store={makeStore({status: 'connected', participantCount: 1, micEnabled: false, camEnabled: false, screenShareEnabled: false})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        fireEvent.click(screen.getByTitle('Share screen'));
        expect(toggleScreenShare).toHaveBeenCalled();
    });

    it('clicking leave button calls leaveActiveConference', () => {
        render(
            <Provider store={makeStore({status: 'connected', participantCount: 1, micEnabled: false, camEnabled: false, screenShareEnabled: false})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        fireEvent.click(screen.getByRole('button', {name: /Leave meeting/}));
        expect(leaveActiveConference).toHaveBeenCalled();
    });

    it('room owner leaving a non-DM channel is offered "End meeting for everyone"', () => {
        render(
            <Provider store={makeStore({status: 'connected', participantCount: 2, isHost: true, isRoomOwner: true, micEnabled: false, camEnabled: false, screenShareEnabled: false})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        fireEvent.click(screen.getByRole('button', {name: /Leave or end meeting/}));
        fireEvent.click(screen.getByRole('button', {name: 'End meeting for everyone'}));
        expect(endActiveMeeting).toHaveBeenCalled();
    });

    it('promoted moderator (isHost but not room owner) only leaves, no end-for-everyone', () => {
        render(
            <Provider store={makeStore({status: 'connected', participantCount: 2, isHost: true, isRoomOwner: false, micEnabled: false, camEnabled: false, screenShareEnabled: false})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        fireEvent.click(screen.getByRole('button', {name: /Leave/}));
        expect(leaveActiveConference).toHaveBeenCalled();
        expect(endActiveMeeting).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', {name: 'End meeting for everyone'})).not.toBeInTheDocument();
    });
});
