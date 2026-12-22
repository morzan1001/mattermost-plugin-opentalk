import {act, fireEvent, render, screen} from '@testing-library/react';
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
    popout?: boolean;
}

function renderButton(ui: ReactElement, opts: RenderOptions = {}) {
    if (opts.popout) {
        window.WebappUtils = {popouts: {isPopoutWindow: () => true}};
    }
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
        expect(button).toHaveClass('call-button', 'ot-call-button');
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
        jest.useRealTimers();
    });

    it('renders the label with an OpenTalk sublabel distinct from Calls', () => {
        renderButton(
            <>
                <CallButtonDropdown/>
                <button type='button'>{'Start call In this channel'}</button>
            </>,
            {plugin: activeInChannel},
        );
        const button = screen.getByTestId('opentalk-call-button-dropdown');
        const calls = screen.getByRole('button', {name: 'Start call In this channel'});

        expect(button).toHaveClass('call-button-dropdown');
        expect(button).toHaveTextContent('Join call');
        expect(button).toHaveTextContent('In this channel · OpenTalk');
        expect(button.querySelector('i')).toHaveClass('icon-phone');
        expect(button).toHaveAccessibleName('Join call In this channel · OpenTalk');
        expect(calls).toHaveAccessibleName('Start call In this channel');
    });

    it('shows progress and disables the menu entry while connecting', () => {
        renderButton(<CallButtonDropdown/>, {plugin: {callButton: {pending: {channelID: 'ch-1', joining: false}}}});
        const button = screen.getByTestId('opentalk-call-button-dropdown');

        expect(button).toHaveTextContent('Starting call…');
        expect(button).toBeDisabled();
        expect(button).toHaveClass('ot-call-button--connecting');
        expect(button.querySelector('.ot-call-button__spinner')).not.toBeNull();
    });

    it.each([
        [
            'in this call',
            {plugin: {session: {status: 'connected', channelID: 'ch-1'}}},
            'You are already in this call.',
        ],
        [
            'in a popout window',
            {popout: true, plugin: activeInChannel},
            'OpenTalk calls are only available in the main window.',
        ],
        [
            'in an archived channel',
            {channel: {id: 'ch-1', type: 'O', delete_at: 10}},
            'OpenTalk calls are not available in archived channels.',
        ],
        [
            'in a DM with a deactivated user',
            {
                channel: {id: 'dm-1', type: 'D', name: 'u1__u2'},
                profiles: {u2: {username: 'bob', delete_at: 5}},
            },
            'OpenTalk calls are not available in direct messages with a deactivated user.',
        ],
    ] as Array<[string, RenderOptions, string]>)('keeps a blocked entry %s hoverable, focusable and clickable', (_name, opts, reason) => {
        jest.useFakeTimers();
        const hostClick = jest.fn();
        renderButton(
            <div onClick={hostClick}>
                <CallButtonDropdown/>
            </div>,
            opts,
        );
        const button = screen.getByTestId('opentalk-call-button-dropdown');

        expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(button).not.toBeDisabled();
        expect(button).toHaveClass('ot-call-button--blocked');
        expect(button).not.toHaveClass('disabled');

        fireEvent.focus(button);
        expect(screen.getByRole('tooltip')).toHaveTextContent(reason);
        fireEvent.blur(button);
        expect(screen.queryByRole('tooltip')).toBeNull();

        fireEvent.mouseEnter(button);
        act(() => {
            jest.advanceTimersByTime(400);
        });
        expect(screen.getByRole('tooltip')).toHaveTextContent(reason);
        fireEvent.mouseLeave(button);
        expect(screen.queryByRole('tooltip')).toBeNull();

        fireEvent.click(button);
        expect(hostClick).toHaveBeenCalledTimes(1);
    });
});

describe('CallButtonIcon and CallButtonText', () => {
    it('names the icon-only mobile header button with OpenTalk', () => {
        renderButton(<CallButtonIcon/>, {plugin: activeInChannel});

        expect(screen.getByText('Join call · OpenTalk')).toHaveClass('ot-sr-only', 'ot-call-button-icon-label');
        expect(document.querySelector('i.icon-phone')).toHaveClass('ot-call-button-menu-icon');
    });

    it('renders the OpenTalk label for the mobile channel menu', () => {
        renderButton(<CallButtonText/>, {plugin: activeInChannel});
        expect(screen.getByText('Join call · OpenTalk')).toBeInTheDocument();

        renderButton(<CallButtonText/>, {locale: 'de'});
        expect(screen.getByText('Anruf starten · OpenTalk')).toBeInTheDocument();
    });

    it('keeps the mobile menu entry distinguishable from a Calls-style entry', () => {
        renderButton(
            <>
                <li role='menuitem'>
                    <div className='leading-element'>
                        <CallButtonIcon/>
                    </div>
                    <div className='label-elements'>
                        <span><CallButtonText/></span>
                    </div>
                </li>
                <li role='menuitem'>{'Start call'}</li>
            </>,
        );
        const items = screen.getAllByRole('menuitem');

        expect(items[0]).toHaveAccessibleName(/Start call · OpenTalk/);
        expect(items[1]).toHaveAccessibleName('Start call');
    });
});
