import {act, fireEvent, render, screen} from '@testing-library/react';
import type {ComponentProps} from 'react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({
    activeConferenceRoomID: jest.fn(),
    startConferenceConnection: jest.fn().mockResolvedValue(undefined),
    switchConference: jest.fn().mockResolvedValue(undefined),
}));

import PostTypeMeeting from './component';

import {activeConferenceRoomID, startConferenceConnection, switchConference} from '../../conference/controller';
import {sessionReducer, setReconnectAttempt, type SessionState} from '../../store/slice_session';
import {PLUGIN_STATE_KEY} from '../../util/selectors';
import {clearAnnouncements, LiveRegion} from '../ui/live_region';

type MeetingPost = ComponentProps<typeof PostTypeMeeting>['post'];

const basePost: MeetingPost = {
    id: 'post-1',
    channel_id: 'ch-1',
    props: {
        room_id: 'room-1',
        host_username: 'alice',
        host_display_name: 'Alice Tester',
        frontend_url: 'https://opentalk.example',
        status: 'STARTED',
        started_at: 1715000000,
    },
};

interface RenderOptions {
    locale?: string;
    session?: Partial<SessionState>;
}

function buildState(session: SessionState, locale?: string) {
    return {
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {
                    u1: {username: 'tester', ...(locale ? {locale} : {})},
                },
            },
        },
        [PLUGIN_STATE_KEY]: {
            oauth: {connection: 'connected'},
            session,
        },
    };
}

function makeStore(opts: RenderOptions = {}) {
    type State = ReturnType<typeof buildState>;
    const initialState = buildState({...sessionReducer(undefined, {type: '@@INIT'}), ...opts.session}, opts.locale);
    return createStore((state: State = initialState, action: {type: string; payload?: unknown}): State => {
        if (!action.type.startsWith('opentalk/session/')) {
            return state;
        }
        return buildState(sessionReducer(state[PLUGIN_STATE_KEY].session, action), opts.locale);
    });
}

function renderWithStore(post: MeetingPost, opts: RenderOptions = {}) {
    return render(
        <Provider store={makeStore(opts)}>
            <PostTypeMeeting post={post}/>
            <LiveRegion/>
        </Provider>,
    );
}

function endedPost(overrides: Partial<MeetingPost['props']> = {}): MeetingPost {
    return {
        ...basePost,
        props: {
            ...basePost.props,
            status: 'ENDED',
            ended_at: 1715000900,
            duration_seconds: 900,
            ...overrides,
        },
    };
}

function defineClipboard(value: unknown) {
    Object.defineProperty(navigator, 'clipboard', {value, configurable: true});
}

describe('PostTypeMeeting', () => {
    beforeEach(() => {
        (activeConferenceRoomID as jest.Mock).mockReset();
        (startConferenceConnection as jest.Mock).mockClear();
        (switchConference as jest.Mock).mockClear();
        clearAnnouncements();
        defineClipboard(undefined);
    });

    afterEach(() => {
        delete window.WebappUtils;
    });

    describe('STARTED card', () => {
        it('renders the themed call card with the host display name and live badge', () => {
            const {container} = renderWithStore(basePost);

            const card = screen.getByTestId('opentalk-post-card');
            expect(card).toHaveClass('ot-surface', 'ot-post-card');
            expect(card.getAttribute('style')).toContain('var(--ot-radius-s)');
            expect(screen.getByText('Alice Tester is inviting you to a call').getAttribute('style')).toContain('var(--ot-text-secondary)');
            expect(container.innerHTML).not.toMatch(/#00b59c|#008f7a|rgba\(\s*63\s*,\s*67\s*,\s*80/i);

            expect(screen.getByText('OpenTalk call')).toBeInTheDocument();
            expect(screen.getByText('Live')).toBeInTheDocument();
            expect(screen.queryByText(/OpenTalk meeting/i)).toBeNull();
        });

        it('falls back to the @username when there is no display name', () => {
            const post: MeetingPost = {...basePost, props: {...basePost.props, host_display_name: undefined}};
            renderWithStore(post);

            expect(screen.getByText('@alice is inviting you to a call')).toBeInTheDocument();
        });

        it('uses button classes and the compass icon helper without native title attributes', () => {
            const {container} = renderWithStore(basePost);

            const join = screen.getByRole('button', {name: 'Join call'});
            expect(join).toHaveClass('btn', 'btn-primary');
            expect(join).not.toHaveAttribute('aria-disabled');
            expect(join.querySelector('i')).toHaveClass('icon', 'icon-video-outline', 'icon--no-spacing', 'icon-16');
            expect(join.querySelector('i')).toHaveAttribute('aria-hidden', 'true');

            const copy = screen.getByRole('button', {name: 'Copy'});
            expect(copy).toHaveClass('btn', 'btn-tertiary', 'btn-sm');
            expect(copy).not.toHaveAttribute('aria-label');

            expect(container.querySelectorAll('[title]')).toHaveLength(0);
            expect(container.querySelector('svg')).toBeNull();
            expect(container.querySelectorAll('i.icon.icon-video-outline')).toHaveLength(2);
        });

        it('calls startConferenceConnection when Join is clicked', () => {
            const store = makeStore();
            render(
                <Provider store={store}>
                    <PostTypeMeeting post={basePost}/>
                </Provider>,
            );
            fireEvent.click(screen.getByRole('button', {name: 'Join call'}));

            expect(startConferenceConnection).toHaveBeenCalledWith('room-1', 'ch-1', 'tester', store);
            expect(switchConference).not.toHaveBeenCalled();
        });

        it('shows dial-in details while the call runs', () => {
            const post: MeetingPost = {...basePost, props: {...basePost.props, dial_in_number: '+49 30 555 1234', dial_in_id: '3786897603', dial_in_pin: '4242'}};
            renderWithStore(post);
            const dialIn = screen.getByText('Phone +49 30 555 1234 · Conference ID 3786897603 · PIN 4242');
            expect(dialIn).toBeInTheDocument();
            expect(dialIn.getAttribute('style')).toContain('var(--ot-font-family-mono)');
        });

        it('labels the guest link without a colon and copies it, announcing the copied state', async () => {
            const writeText = jest.fn().mockResolvedValue(undefined);
            defineClipboard({writeText});
            renderWithStore(basePost);

            expect(screen.getByText('Guest link')).toBeInTheDocument();
            const guestURL = screen.getByText('https://opentalk.example/room/room-1');
            expect(guestURL).toBeInTheDocument();
            expect(guestURL.getAttribute('style')).toContain('var(--ot-font-family-mono)');
            fireEvent.click(screen.getByRole('button', {name: 'Copy'}));

            expect(writeText).toHaveBeenCalledWith('https://opentalk.example/room/room-1');
            expect(await screen.findByRole('button', {name: 'Copied'})).toBeInTheDocument();
            expect(screen.getByRole('status')).toHaveTextContent('Copied');
        });

        it('describes the copy target in a tooltip instead of a native title', () => {
            renderWithStore(basePost);
            fireEvent.focus(screen.getByRole('button', {name: 'Copy'}));

            expect(screen.getByRole('tooltip')).toHaveTextContent('Copy guest link');
        });

        it('leaves the room link for a manual copy where the browser has no clipboard', () => {
            renderWithStore(basePost);

            expect(() => fireEvent.click(screen.getByRole('button', {name: 'Copy'}))).not.toThrow();
            expect(screen.getByText('https://opentalk.example/room/room-1')).toBeInTheDocument();
            expect(screen.queryByRole('button', {name: 'Copied'})).toBeNull();
        });

        it('uses the German call copy', () => {
            renderWithStore(basePost, {locale: 'de'});

            expect(screen.getByText('OpenTalk-Anruf')).toBeInTheDocument();
            expect(screen.getByText('Alice Tester lädt dich zu einem Anruf ein')).toBeInTheDocument();
            expect(screen.getByText('Link für Gäste')).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Kopieren'})).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Anruf beitreten'})).toBeInTheDocument();
        });
    });

    describe('Join while in another call', () => {
        it('disables Join as Already in call when the card is the call the user is in', () => {
            (activeConferenceRoomID as jest.Mock).mockReturnValue('room-1');
            renderWithStore(basePost, {session: {status: 'connected', roomID: 'room-1'}});

            const join = screen.getByRole('button', {name: 'Already in call'});
            expect(join).toHaveAttribute('aria-disabled', 'true');
            fireEvent.click(join);
            expect(startConferenceConnection).not.toHaveBeenCalled();
            expect(switchConference).not.toHaveBeenCalled();

            fireEvent.focus(join);
            expect(screen.getByRole('tooltip')).toHaveTextContent('You are already in a call');
        });

        it('offers Switch call and runs switchConference when the user is in a different call', () => {
            (activeConferenceRoomID as jest.Mock).mockReturnValue('room-other');
            const store = makeStore({session: {status: 'connected', roomID: 'room-other'}});
            render(
                <Provider store={store}>
                    <PostTypeMeeting post={basePost}/>
                </Provider>,
            );

            const join = screen.getByRole('button', {name: 'Switch call'});
            expect(join).not.toHaveAttribute('aria-disabled');
            fireEvent.focus(join);
            expect(screen.getByRole('tooltip')).toHaveTextContent('Leave the current call and join this one');

            fireEvent.click(join);
            expect(switchConference).toHaveBeenCalledWith('room-1', 'ch-1', 'tester', store);
            expect(startConferenceConnection).not.toHaveBeenCalled();
        });

        it('uses the selected session room when the controller has no active room', () => {
            const store = makeStore({session: {status: 'connected', roomID: 'room-other'}});
            render(
                <Provider store={store}>
                    <PostTypeMeeting post={basePost}/>
                </Provider>,
            );

            fireEvent.click(screen.getByRole('button', {name: 'Switch call'}));
            expect(switchConference).toHaveBeenCalledWith('room-1', 'ch-1', 'tester', store);
        });

        it('uses the German compare-and-switch copy', () => {
            (activeConferenceRoomID as jest.Mock).mockReturnValue('room-1');
            const first = renderWithStore(basePost, {locale: 'de', session: {status: 'connected', roomID: 'room-1'}});
            expect(screen.getByRole('button', {name: 'Bereits im Anruf'})).toBeInTheDocument();
            first.unmount();

            (activeConferenceRoomID as jest.Mock).mockReturnValue('room-other');
            renderWithStore(basePost, {locale: 'de', session: {status: 'connected', roomID: 'room-other'}});
            expect(screen.getByRole('button', {name: 'Anruf wechseln'})).toBeInTheDocument();
        });

        it('leaves Already in call when a dropped call gives up reconnecting', () => {
            (activeConferenceRoomID as jest.Mock).mockReturnValue('room-1');
            const store = makeStore({session: {status: 'idle', reconnectAttempt: 2}});
            render(
                <Provider store={store}>
                    <PostTypeMeeting post={basePost}/>
                </Provider>,
            );

            expect(screen.getByRole('button', {name: 'Already in call'})).toBeInTheDocument();

            (activeConferenceRoomID as jest.Mock).mockReturnValue(undefined);
            act(() => {
                store.dispatch(setReconnectAttempt(0));
            });

            const join = screen.getByRole('button', {name: 'Join call'});
            expect(join).not.toHaveAttribute('aria-disabled');
        });
    });

    describe('popout window', () => {
        it('blocks Join locally and explains that calls live in the main window', () => {
            window.WebappUtils = {popouts: {isPopoutWindow: () => true}};
            renderWithStore(basePost);

            const join = screen.getByRole('button', {name: 'Join call'});
            expect(join).toHaveAttribute('aria-disabled', 'true');
            fireEvent.click(join);
            expect(startConferenceConnection).not.toHaveBeenCalled();
            expect(switchConference).not.toHaveBeenCalled();

            fireEvent.focus(join);
            expect(screen.getByRole('tooltip')).toHaveTextContent('OpenTalk calls are only available in the main window.');
        });
    });

    describe('ENDED and MISSED cards', () => {
        it('collapses an ended call to a compact row and expands the details on click', () => {
            renderWithStore(endedPost());

            const toggle = screen.getByTestId('opentalk-post-card-toggle');
            expect(screen.getByTestId('opentalk-post-card')).toHaveClass('ot-surface', 'ot-post-card');
            expect(toggle).toHaveClass('btn', 'btn-quaternary');
            expect(toggle).toHaveAttribute('aria-expanded', 'false');
            expect(toggle).not.toHaveAttribute('aria-controls');
            expect(toggle).toHaveTextContent('OpenTalk call');
            expect(toggle).toHaveTextContent('Call ended · Duration 15:00');
            expect(toggle.querySelector('i.icon-chevron-down')).toBeInTheDocument();
            expect(screen.queryByText('Started by Alice Tester')).toBeNull();
            expect(screen.queryByRole('button', {name: /Join call/})).toBeNull();

            fireEvent.click(toggle);

            expect(toggle).toHaveAttribute('aria-expanded', 'true');
            const controls = toggle.getAttribute('aria-controls');
            expect(controls).toBeTruthy();
            expect(document.getElementById(controls!)).toBeInTheDocument();
            expect(toggle).toHaveTextContent('Started by Alice Tester');
            expect(toggle).toHaveTextContent('Ended');
            expect(toggle.querySelector('i.icon-chevron-up')).toBeInTheDocument();
            expect(screen.getByText('Call ended · Duration 15:00')).toBeInTheDocument();

            fireEvent.click(toggle);

            expect(toggle).toHaveAttribute('aria-expanded', 'false');
            expect(toggle).not.toHaveAttribute('aria-controls');
            expect(screen.queryByText('Started by Alice Tester')).toBeNull();
        });

        it('hides dial-in details, guest link and Copy on ended and missed calls even when expanded', () => {
            const p = endedPost({dial_in_number: '+49 30 555 1234', dial_in_id: '3786897603', dial_in_pin: '4242'});
            renderWithStore(p);
            fireEvent.click(screen.getByTestId('opentalk-post-card-toggle'));

            expect(screen.queryByText(/Phone \+49 30 555 1234/)).toBeNull();
            expect(screen.queryByText(/opentalk\.example\/room/)).toBeNull();
            expect(screen.queryByRole('button', {name: 'Copy'})).toBeNull();

            renderWithStore({...p, props: {...p.props, status: 'MISSED'}});
            fireEvent.click(screen.getAllByTestId('opentalk-post-card-toggle')[1]);
            expect(screen.queryByText(/Phone \+49 30 555 1234/)).toBeNull();
            expect(screen.queryByRole('button', {name: 'Copy'})).toBeNull();
        });

        it('shows a missed call with the nobody-joined summary and the host on expand', () => {
            const p: MeetingPost = {...basePost, props: {...basePost.props, status: 'MISSED'}};
            renderWithStore(p);

            expect(screen.getByTestId('opentalk-post-card-toggle')).toHaveTextContent('Missed call · nobody joined');
            fireEvent.click(screen.getByTestId('opentalk-post-card-toggle'));

            expect(screen.getByText('Started by Alice Tester')).toBeInTheDocument();
            expect(screen.getByText('Missed')).toBeInTheDocument();
        });

        it('shows no duration and no stray 0 for a call ended within its first second', () => {
            const {container} = renderWithStore(endedPost({duration_seconds: 0}));

            expect(screen.getByTestId('opentalk-post-card-toggle')).toHaveTextContent('Call ended');
            expect(container.textContent).not.toMatch(/Duration|0:00|(^|\D)0($|\D)/);
        });

        it('uses the German ended and missed copy', () => {
            renderWithStore(endedPost(), {locale: 'de'});
            const toggle = screen.getByTestId('opentalk-post-card-toggle');
            expect(toggle).toHaveTextContent('OpenTalk-Anruf');
            expect(toggle).toHaveTextContent('Anruf beendet · Dauer 15:00');

            fireEvent.click(toggle);
            expect(screen.getByText('Gestartet von Alice Tester')).toBeInTheDocument();
            expect(screen.getByText('Beendet')).toBeInTheDocument();

            renderWithStore({...basePost, props: {...basePost.props, status: 'MISSED'}}, {locale: 'de'});
            expect(screen.getAllByTestId('opentalk-post-card-toggle')[1]).toHaveTextContent('Verpasster Anruf · niemand ist beigetreten');
        });
    });
});
