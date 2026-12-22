import {fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import {ExpandedHeader} from './expanded_header';

import {PLUGIN_STATE_KEY} from '../../util/selectors';

const stateKey = PLUGIN_STATE_KEY;

interface HeaderOverrides {
    channelName?: string;
    participantCount?: number;
    sharer?: {id: string; displayName: string};
    panelOpen?: boolean;
    isFullscreen?: boolean;
    onTogglePanel?: () => void;
    onToggleFullscreen?: () => void;
    titleId?: string;
    locale?: string;
}

function renderHeader(overrides: HeaderOverrides) {
    const {sharer} = overrides;
    const users = overrides.locale ? {currentUserId: 'me', profiles: {me: {locale: overrides.locale}}} : {currentUserId: 'me', profiles: {}};
    const store = createStore(() => ({
        [stateKey]: {
            session: {channelID: 'c1', participantCount: overrides.participantCount ?? 0},
            participants: sharer ? {byId: {[sharer.id]: sharer}, order: [sharer.id]} : {byId: {}, order: []},
            tracks: {perParticipant: sharer ? {[sharer.id]: {screenTrackId: 'screen-1'}} : {}, activeSpeakers: []},
        },
        entities: {users, channels: {channels: {c1: {display_name: overrides.channelName ?? 'Team'}}}},
    }));

    return render(
        <Provider store={store}>
            <ExpandedHeader
                mode='grid'
                onModeChange={jest.fn()}
                panelOpen={overrides.panelOpen ?? false}
                onTogglePanel={overrides.onTogglePanel ?? jest.fn()}
                isFullscreen={overrides.isFullscreen ?? false}
                onToggleFullscreen={overrides.onToggleFullscreen ?? jest.fn()}
                titleId={overrides.titleId}
            />
        </Provider>,
    );
}

describe('ExpandedHeader', () => {
    it('shows the channel name when Mattermost provides one', () => {
        renderHeader({channelName: 'Team', participantCount: 3});
        expect(screen.getByText('Team')).toBeInTheDocument();
    });

    it('falls back to the generic call title for channels without a display name', () => {
        renderHeader({channelName: '', participantCount: 3});
        expect(screen.getByText('OpenTalk call')).toBeInTheDocument();
    });

    it('carries the dialog title id on the title', () => {
        renderHeader({channelName: 'Team', titleId: 'call-title'});
        expect(screen.getByText('Team')).toHaveAttribute('id', 'call-title');
    });

    it('counts participants with a singular noun at one', () => {
        renderHeader({participantCount: 1});
        expect(screen.getByText('1 participant')).toBeInTheDocument();
    });

    it('counts participants with a plural noun above one', () => {
        renderHeader({participantCount: 3});
        expect(screen.getByText('3 participants')).toBeInTheDocument();
    });

    it('names the participant who is sharing their screen', () => {
        renderHeader({sharer: {id: 'p2', displayName: 'Bernd'}});
        expect(screen.getByTestId('expanded-header-sharing')).toHaveTextContent('Bernd');
        expect(screen.getByTestId('expanded-header-sharing')).toHaveClass('ot-expanded-header__sharing');
    });

    it('renders no sharing notice when nobody shares', () => {
        renderHeader({});
        expect(screen.queryByTestId('expanded-header-sharing')).toBeNull();
    });

    it('uses compass glyphs for the panel and fullscreen toggles', () => {
        const {unmount} = renderHeader({isFullscreen: false});
        expect(screen.getByTestId('expanded-header-panel-toggle').querySelector('i')).toHaveClass('icon', 'icon-account-multiple-outline', 'icon-20');
        expect(screen.getByTestId('expanded-header-fullscreen-toggle').querySelector('i')).toHaveClass('icon-arrow-expand-all');
        unmount();

        renderHeader({isFullscreen: true});
        expect(screen.getByTestId('expanded-header-fullscreen-toggle').querySelector('i')).toHaveClass('icon-arrow-collapse');
    });

    it('styles the header toggles through the header button class without inline styles', () => {
        renderHeader({});
        for (const id of ['expanded-header-panel-toggle', 'expanded-header-fullscreen-toggle']) {
            const button = screen.getByTestId(id);
            expect(button).toHaveClass('ot-expanded-header__button');
            expect(button).not.toHaveAttribute('style');
        }
    });

    it('labels browser fullscreen distinctly from the expanded view', () => {
        const {unmount} = renderHeader({isFullscreen: false});
        expect(screen.getByTestId('expanded-header-fullscreen-toggle')).toHaveAttribute('aria-label', 'Full screen');
        unmount();

        renderHeader({isFullscreen: true});
        expect(screen.getByTestId('expanded-header-fullscreen-toggle')).toHaveAttribute('aria-label', 'Exit full screen');
    });

    it('uses the German call and fullscreen copy', () => {
        renderHeader({channelName: '', locale: 'de'});
        expect(screen.getByText('OpenTalk-Anruf')).toBeInTheDocument();
        expect(screen.getByTestId('expanded-header-fullscreen-toggle')).toHaveAttribute('aria-label', 'Vollbild');
    });

    it('shows the toggle labels and shortcut hints in tooltips instead of title', () => {
        renderHeader({panelOpen: false, isFullscreen: false});
        const panel = screen.getByTestId('expanded-header-panel-toggle');
        expect(panel).not.toHaveAttribute('title');
        expect(panel).toHaveAttribute('aria-expanded', 'false');
        expect(panel).not.toHaveAttribute('aria-controls');

        fireEvent.focus(panel);
        const tooltip = screen.getByRole('tooltip');
        expect(tooltip).toHaveTextContent('Show participant list');
        expect(tooltip).toHaveTextContent('P');

        fireEvent.blur(panel);
        const fullscreen = screen.getByTestId('expanded-header-fullscreen-toggle');
        expect(fullscreen).not.toHaveAttribute('title');
        fireEvent.focus(fullscreen);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Full screen');
    });

    it('omits shortcut hints when call shortcuts are disabled', () => {
        localStorage.setItem('opentalk:call-shortcuts:v1', 'false');
        try {
            renderHeader({panelOpen: false, isFullscreen: false});
            const panel = screen.getByTestId('expanded-header-panel-toggle');
            fireEvent.focus(panel);
            expect(screen.getByRole('tooltip')).toHaveTextContent('Show participant list');
            expect(screen.getByRole('tooltip').querySelector('.ot-tooltip__shortcut')).toBeNull();

            fireEvent.blur(panel);
            const fullscreen = screen.getByTestId('expanded-header-fullscreen-toggle');
            fireEvent.focus(fullscreen);
            expect(screen.getByRole('tooltip')).toHaveTextContent('Full screen');
            expect(screen.getByRole('tooltip').querySelector('.ot-tooltip__shortcut')).toBeNull();
        } finally {
            localStorage.removeItem('opentalk:call-shortcuts:v1');
        }
    });

    it('toggles the panel and fullscreen through their buttons', () => {
        const onTogglePanel = jest.fn();
        const onToggleFullscreen = jest.fn();
        renderHeader({onTogglePanel, onToggleFullscreen});
        fireEvent.click(screen.getByTestId('expanded-header-panel-toggle'));
        fireEvent.click(screen.getByTestId('expanded-header-fullscreen-toggle'));
        expect(onTogglePanel).toHaveBeenCalled();
        expect(onToggleFullscreen).toHaveBeenCalled();
    });

    it('points the open panel toggle at the participant panel', () => {
        renderHeader({panelOpen: true});
        const panel = screen.getByTestId('expanded-header-panel-toggle');
        expect(panel).toHaveAttribute('aria-expanded', 'true');
        expect(panel).toHaveAttribute('aria-controls', 'participant-panel');
        expect(panel).toHaveAttribute('aria-label', 'Hide participant list');
    });
});
