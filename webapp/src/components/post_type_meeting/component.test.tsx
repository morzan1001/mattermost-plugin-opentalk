import {render, screen, fireEvent} from '@testing-library/react';
import type {ComponentProps} from 'react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({
    startConferenceConnection: jest.fn().mockResolvedValue(undefined),
}));

import PostTypeMeeting from './component';

import {startConferenceConnection} from '../../conference/controller';

type MeetingPost = ComponentProps<typeof PostTypeMeeting>['post'];

const basePost: MeetingPost = {
    id: 'post-1',
    channel_id: 'ch-1',
    props: {
        room_id: 'room-1',
        host_username: 'alice',
        frontend_url: 'https://opentalk.example',
        status: 'STARTED',
        started_at: 1715000000,
    },
};

function makeStore() {
    return createStore(() => ({
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {u1: {username: 'tester'}},
            },
        },
        'plugins-com.github.morzan1001.mattermost-plugin-opentalk': {
            oauth: {connection: 'connected'},
            session: {status: 'idle', participantCount: 0},
        },
    }));
}

function renderWithStore(post: MeetingPost) {
    return render(
        <Provider store={makeStore()}>
            <PostTypeMeeting post={post}/>
        </Provider>,
    );
}

describe('PostTypeMeeting', () => {
    beforeEach(() => {
        (startConferenceConnection as jest.Mock).mockClear();
    });

    it('renders host + join button for STARTED meeting', () => {
        const {container} = renderWithStore(basePost);
        expect(screen.getByText(/alice/)).toBeInTheDocument();
        const join = screen.getByRole('button', {name: /Join meeting/i});
        expect(join).toBeInTheDocument();
        expect(join.querySelector('i')).toHaveClass('icon', 'icon-video-outline');
        expect(container.querySelectorAll('i.icon-video-outline')).toHaveLength(2);
        expect(container.querySelector('svg')).toBeNull();
    });

    it('calls startConferenceConnection when JOIN clicked', () => {
        renderWithStore(basePost);
        fireEvent.click(screen.getByRole('button', {name: /Join meeting/i}));
        expect(startConferenceConnection).toHaveBeenCalledWith(
            'room-1',
            'ch-1',
            'tester',
            expect.any(Object),
        );
    });

    it('shows number, conference ID and PIN when the card carries dial-in details', () => {
        const p: MeetingPost = {...basePost, props: {...basePost.props, dial_in_number: '+49 30 555 1234', dial_in_id: '3786897603', dial_in_pin: '4242'}};
        renderWithStore(p);
        expect(screen.getByText('Phone +49 30 555 1234 · Conference ID 3786897603 · PIN 4242')).toBeInTheDocument();
    });

    it('shows and copies the room link for guests outside Mattermost while the meeting runs', async () => {
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {value: {writeText}, configurable: true});
        renderWithStore(basePost);

        expect(screen.getByText('https://opentalk.example/room/room-1')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Copy guest link'}));

        expect(writeText).toHaveBeenCalledWith('https://opentalk.example/room/room-1');
        expect(await screen.findByText('Copied')).toBeInTheDocument();
    });

    it('leaves the room link for a manual copy where the browser has no clipboard', () => {
        Object.defineProperty(navigator, 'clipboard', {value: undefined, configurable: true});
        renderWithStore(basePost);

        expect(() => fireEvent.click(screen.getByRole('button', {name: 'Copy guest link'}))).not.toThrow();
        expect(screen.getByText('https://opentalk.example/room/room-1')).toBeInTheDocument();
        expect(screen.queryByText('Copied')).toBeNull();
    });

    it('drops the room link once the meeting ended', () => {
        renderWithStore({...basePost, props: {...basePost.props, status: 'ENDED', ended_at: 1715000600, duration_seconds: 600}});
        expect(screen.queryByText(/opentalk\.example\/room/)).toBeNull();
    });

    it('shows ENDED state without JOIN button + duration', () => {
        const p: MeetingPost = {
            ...basePost,
            props: {
                ...basePost.props,
                status: 'ENDED',
                ended_at: 1715000900,
                duration_seconds: 900,
            },
        };
        renderWithStore(p);
        expect(screen.queryByRole('button', {name: /Join meeting/i})).toBeNull();
        expect(screen.getByText(/Meeting ended/)).toBeInTheDocument();
        expect(screen.getByText(/15:00/)).toBeInTheDocument();
    });

    it('shows no duration line, and no stray 0, for a meeting ended within its first second', () => {
        const p: MeetingPost = {...basePost, props: {...basePost.props, status: 'ENDED', duration_seconds: 0}};
        const {container} = renderWithStore(p);
        expect(screen.queryByText(/Meeting ended/)).toBeNull();
        expect(container.textContent).not.toMatch(/(^|\D)0($|\D)/);
    });

    it('shows MISSED state', () => {
        const p: MeetingPost = {...basePost, props: {...basePost.props, status: 'MISSED'}};
        renderWithStore(p);
        expect(screen.queryByRole('button', {name: /Join meeting/i})).toBeNull();
        expect(screen.getByText(/Meeting missed/)).toBeInTheDocument();
    });
});
