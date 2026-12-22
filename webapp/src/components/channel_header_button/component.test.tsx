import {fireEvent, render, screen} from '@testing-library/react';
import type {ReactElement} from 'react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import CallButton, {CallButtonDropdown, CallButtonIcon, CallButtonText} from './component';

import {PLUGIN_STATE_KEY} from '../../util/selectors';

jest.mock('../../conference/controller', () => ({
    activeConferenceChannelID: jest.fn(),
    startConferenceConnection: jest.fn(),
}));

interface RenderOptions {
    plugin?: Record<string, unknown>;
    channel?: {id: string; type?: string; name?: string; delete_at?: number} | null;
    profiles?: Record<string, object>;
    locale?: string;
}

function renderButton(ui: ReactElement, opts: RenderOptions = {}) {
    const channel = opts.channel === undefined ? {id: 'ch-1', type: 'O'} : opts.channel;
    const channels = channel ? {[channel.id]: channel} : {};
    const store = createStore(() => ({
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {
                    u1: {username: 'alice', ...(opts.locale ? {locale: opts.locale} : {})},
                    ...opts.profiles,
                },
            },
            channels: {currentChannelId: channel?.id, channels},
        },
        [PLUGIN_STATE_KEY]: {
            session: {status: 'idle'},
            callButton: {},
            activeMeetings: {byChannelID: {}, changes: {}},
            ...opts.plugin,
        },
    }));
    return render(<Provider store={store}>{ui}</Provider>);
}

const activeInChannel = {
    activeMeetings: {
        byChannelID: {'ch-1': {channelID: 'ch-1', roomID: 'room-1', hostUserID: 'host-1', hostName: 'Bob', receivedAt: 1000}},
        changes: {},
    },
};

describe('CallButton', () => {
    afterEach(() => {
        delete window.WebappUtils;
    });

    it('renders Start call with the compass phone glyph', () => {
        renderButton(<CallButton/>);
        const button = screen.getByTestId('opentalk-call-button');

        expect(button).toHaveTextContent('Start call');
        expect(button).toHaveClass('call-button');
        expect(button).toHaveAttribute('type', 'button');
        expect(button).not.toBeDisabled();
        expect(button).not.toHaveAttribute('aria-disabled');
        const icon = button.querySelector('i');
        expect(icon).toHaveClass('icon', 'icon-phone', 'icon--no-spacing');
        expect(icon).toHaveAttribute('aria-hidden', 'true');
        expect(button.querySelector('.ot-call-button__spinner')).toBeNull();
    });

    it('renders Join call when a call is running in the current channel', () => {
        renderButton(<CallButton/>, {plugin: activeInChannel});

        expect(screen.getByTestId('opentalk-call-button')).toHaveTextContent('Join call');
    });

    it('hides without a current channel', () => {
        const {container} = renderButton(<CallButton/>, {channel: null});

        expect(container).toBeEmptyDOMElement();
    });

    it('explains in a tooltip that the user is already in this call', () => {
        renderButton(<CallButton/>, {plugin: {session: {status: 'connected', channelID: 'ch-1'}}});
        const button = screen.getByTestId('opentalk-call-button');

        expect(button).toHaveTextContent('Join call');
        expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(button).toHaveClass('ot-call-button--blocked');

        fireEvent.focus(button);
        expect(screen.getByRole('tooltip')).toHaveTextContent('You are already in this call.');
    });

    it('shows Starting call… with a spinner while the header request runs', () => {
        renderButton(<CallButton/>, {plugin: {callButton: {pending: {channelID: 'ch-1', joining: false}}}});
        const button = screen.getByTestId('opentalk-call-button');

        expect(button).toHaveTextContent('Starting call…');
        expect(button).toBeDisabled();
        expect(button).toHaveClass('ot-call-button--connecting');
        expect(button.querySelector('.ot-call-button__spinner')).not.toBeNull();
        expect(button.querySelector('i')).toBeNull();
    });

    it('shows Joining call… when the header request joins a running call', () => {
        renderButton(<CallButton/>, {plugin: {callButton: {pending: {channelID: 'ch-1', joining: true}}}});

        expect(screen.getByTestId('opentalk-call-button')).toHaveTextContent('Joining call…');
    });

    it('shows Joining call… while the session connects to a running call started elsewhere', () => {
        renderButton(<CallButton/>, {plugin: {...activeInChannel, session: {status: 'connecting', channelID: 'ch-1'}}});
        const button = screen.getByTestId('opentalk-call-button');

        expect(button).toHaveTextContent('Joining call…');
        expect(button).toBeDisabled();
        expect(button.querySelector('.ot-call-button__spinner')).not.toBeNull();
    });

    it('explains that calls are unavailable in an archived channel', () => {
        renderButton(<CallButton/>, {channel: {id: 'ch-1', type: 'O', delete_at: 10}});
        const button = screen.getByTestId('opentalk-call-button');

        expect(button).toHaveTextContent('Start call');
        expect(button).toHaveAttribute('aria-disabled', 'true');

        fireEvent.focus(button);
        expect(screen.getByRole('tooltip')).toHaveTextContent('OpenTalk calls are not available in archived channels.');
    });

    it('explains that calls are unavailable in a DM with a deactivated user', () => {
        renderButton(<CallButton/>, {
            channel: {id: 'dm-1', type: 'D', name: 'u1__u2'},
            profiles: {u2: {username: 'bob', delete_at: 5}},
        });
        const button = screen.getByTestId('opentalk-call-button');

        expect(button).toHaveAttribute('aria-disabled', 'true');
        fireEvent.focus(button);
        expect(screen.getByRole('tooltip')).toHaveTextContent('OpenTalk calls are not available in direct messages with a deactivated user.');
    });

    it('explains that calls are only available in the main window', () => {
        window.WebappUtils = {popouts: {isPopoutWindow: () => true}};
        renderButton(<CallButton/>, {plugin: activeInChannel});
        const button = screen.getByTestId('opentalk-call-button');

        expect(button).toHaveTextContent('Join call');
        expect(button).toHaveAttribute('aria-disabled', 'true');
        fireEvent.focus(button);
        expect(screen.getByRole('tooltip')).toHaveTextContent('OpenTalk calls are only available in the main window.');
    });

    it('uses the German labels', () => {
        renderButton(<CallButton/>, {locale: 'de'});
        expect(screen.getByTestId('opentalk-call-button')).toHaveTextContent('Anruf starten');

        renderButton(<CallButton/>, {locale: 'de', plugin: {...activeInChannel, callButton: {pending: {channelID: 'ch-1', joining: true}}}});
        expect(screen.getAllByTestId('opentalk-call-button')[1]).toHaveTextContent('Anruf beitreten…');
    });
});

describe('CallButtonDropdown', () => {
    afterEach(() => {
        delete window.WebappUtils;
    });

    it('renders the label with the channel sublabel', () => {
        renderButton(<CallButtonDropdown/>, {plugin: activeInChannel});
        const button = screen.getByTestId('opentalk-call-button-dropdown');

        expect(button).toHaveClass('call-button-dropdown');
        expect(button).toHaveTextContent('Join call');
        expect(button).toHaveTextContent('In this channel');
        expect(button.querySelector('i')).toHaveClass('icon-phone');
    });

    it('shows progress and disables the menu entry while connecting', () => {
        renderButton(<CallButtonDropdown/>, {plugin: {callButton: {pending: {channelID: 'ch-1', joining: false}}}});
        const button = screen.getByTestId('opentalk-call-button-dropdown');

        expect(button).toHaveTextContent('Starting call…');
        expect(button).toBeDisabled();
        expect(button.querySelector('.ot-call-button__spinner')).not.toBeNull();
    });

    it('marks a blocked menu entry disabled and explains why', () => {
        renderButton(<CallButtonDropdown/>, {channel: {id: 'ch-1', type: 'O', delete_at: 10}});
        const button = screen.getByTestId('opentalk-call-button-dropdown');

        expect(button).toHaveClass('disabled');
        expect(button).toHaveAttribute('aria-disabled', 'true');
        fireEvent.focus(button);
        expect(screen.getByRole('tooltip')).toHaveTextContent('OpenTalk calls are not available in archived channels.');
    });
});

describe('CallButtonIcon and CallButtonText', () => {
    it('names the icon-only mobile header button', () => {
        renderButton(<CallButtonIcon/>, {plugin: activeInChannel});

        expect(screen.getByText('Join call')).toHaveClass('ot-sr-only');
        expect(document.querySelector('i.icon-phone')).toHaveClass('ot-call-button-menu-icon');
    });

    it('renders the label for the mobile channel menu', () => {
        renderButton(<CallButtonText/>, {plugin: activeInChannel});

        expect(screen.getByText('Join call')).toBeInTheDocument();
    });
});
