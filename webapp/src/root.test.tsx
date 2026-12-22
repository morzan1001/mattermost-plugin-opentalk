import {act, fireEvent, screen} from '@testing-library/react';
import type {ReactElement} from 'react';
import {createStore} from 'redux';
import type {Action, Store} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import ChannelCallToast from './components/channel_call_toast/component';
import {isChannelToastHosted} from './components/channel_call_toast/slot';
import {startMeetingAction} from './components/channel_header_button/action';
import CallButton, {CallButtonDropdown, CallButtonIcon, CallButtonText} from './components/channel_header_button/component';
import PostTypeMeeting from './components/post_type_meeting/component';
import {mountPopoutNoticeRoot, mountSessionRoot, registerCallHostComponents} from './root';
import type {PluginRegistry, WithTooltipProps} from './types/mattermost-webapp';

jest.mock('./components/audio_renderer/component', () => {
    const React = require('react');
    return function AudioRendererStub() {
        return React.createElement('div', {'data-testid': 'audio-renderer'});
    };
});
jest.mock('./components/meeting_mini_bar/component', () => {
    const React = require('react');
    const {Tooltip} = require('./components/ui/tooltip');
    return function MeetingMiniBarStub() {
        return React.createElement(
            'div',
            {'data-testid': 'mini-bar'},
            React.createElement(
                Tooltip,
                {title: 'Mute'},
                React.createElement('button', {type: 'button', 'data-testid': 'mini-bar-mic'}, 'Mic'),
            ),
        );
    };
});
jest.mock('./components/expanded_view/component', () => {
    const React = require('react');
    return function ExpandedViewStub() {
        return React.createElement('div', {'data-testid': 'expanded-view'});
    };
});
jest.mock('./components/incoming_call_modal/component', () => {
    const React = require('react');
    return function IncomingCallModalStub() {
        return React.createElement('div', {'data-testid': 'incoming-call-modal'});
    };
});
jest.mock('./components/switch_call_modal/component', () => {
    const React = require('react');
    return function SwitchCallModalStub() {
        return React.createElement('div', {'data-testid': 'switch-call-modal'});
    };
});
jest.mock('./components/screen_picker_modal/component', () => {
    const React = require('react');
    return function ScreenPickerModalStub() {
        return React.createElement('div', {'data-testid': 'screen-picker-modal'});
    };
});
jest.mock('./components/waiting_room_panel/component', () => {
    const React = require('react');
    return function WaitingRoomPanelStub() {
        return React.createElement('div', {'data-testid': 'waiting-room-panel'});
    };
});
jest.mock('./components/consent_prompt/component', () => {
    const React = require('react');
    return function ConsentPromptStub() {
        return React.createElement('div', {'data-testid': 'consent-prompt'});
    };
});
jest.mock('./components/device_connect/modal', () => {
    const React = require('react');
    return function DeviceConnectModalStub() {
        return React.createElement('div', {'data-testid': 'device-connect-modal'});
    };
});
jest.mock('./components/notice_stack/component', () => {
    const React = require('react');
    const {Tooltip} = require('./components/ui/tooltip');
    return function NoticeStackStub() {
        return React.createElement(
            'div',
            {'data-testid': 'notice-stack'},
            React.createElement(
                Tooltip,
                {title: 'Dismiss'},
                React.createElement('button', {type: 'button', 'data-testid': 'notice-stack-dismiss'}, 'Dismiss'),
            ),
        );
    };
});
jest.mock('./components/ui/live_region', () => {
    const React = require('react');
    return {
        LiveRegion: function LiveRegionStub() {
            return React.createElement('div', {'data-testid': 'live-region'});
        },
    };
});
jest.mock('./components/post_type_meeting/component', () => {
    const React = require('react');
    return function PostTypeMeetingStub() {
        return React.createElement('div', {'data-testid': 'post-type-meeting'});
    };
});
jest.mock('./components/channel_call_toast/component', () => {
    const React = require('react');
    return function ChannelCallToastStub() {
        return React.createElement('div', {'data-testid': 'channel-call-toast'});
    };
});
jest.mock('./components/channel_header_button/component', () => {
    const React = require('react');
    const stub = (name: string, testId: string) => {
        return function CallButtonStub() {
            return React.createElement('button', {type: 'button', 'data-testid': testId, 'aria-label': name});
        };
    };
    return {
        __esModule: true,
        default: stub('CallButton', 'stub-call-button'),
        CallButtonDropdown: stub('CallButtonDropdown', 'stub-call-button-dropdown'),
        CallButtonIcon: stub('CallButtonIcon', 'stub-call-button-icon'),
        CallButtonText: stub('CallButtonText', 'stub-call-button-text'),
    };
});
jest.mock('./components/channel_header_button/action', () => ({
    startMeetingAction: jest.fn(() => jest.fn()),
}));

const SESSION_SURFACES = [
    'live-region',
    'audio-renderer',
    'mini-bar',
    'expanded-view',
    'incoming-call-modal',
    'switch-call-modal',
    'screen-picker-modal',
    'waiting-room-panel',
    'consent-prompt',
    'device-connect-modal',
    'notice-stack',
];

function makeStore(): Store<GlobalState, Action> {
    return createStore(() => ({})) as unknown as Store<GlobalState, Action>;
}

describe('mountSessionRoot', () => {
    afterEach(() => {
        document.getElementById('opentalk')?.remove();
        delete window.WebappUtils;
        jest.useRealTimers();
    });

    it('mounts every session surface once into div#opentalk', async () => {
        let unmount!: () => void;
        await act(async () => {
            unmount = mountSessionRoot(makeStore());
        });

        const root = document.getElementById('opentalk');
        expect(root).toHaveClass('ot-root');
        for (const testId of SESSION_SURFACES) {
            expect(screen.getAllByTestId(testId)).toHaveLength(1);
            expect(root).toContainElement(screen.getByTestId(testId));
        }

        await act(async () => {
            unmount();
        });
        expect(document.getElementById('opentalk')).toBeNull();
        expect(screen.queryByTestId('mini-bar')).toBeNull();
    });

    it('keeps the root mounted and uses the fallback tooltip when the host publishes WithTooltip', async () => {
        const hostCalls: WithTooltipProps[] = [];
        function HostWithTooltip(props: WithTooltipProps): ReactElement {
            hostCalls.push(props);
            throw new Error('[React Intl] Could not find required `intl` object');
        }
        window.WebappUtils = {components: {WithTooltip: HostWithTooltip}};
        jest.useFakeTimers();

        let unmount!: () => void;
        await act(async () => {
            unmount = mountSessionRoot(makeStore());
        });

        const root = document.getElementById('opentalk');
        const mic = screen.getByTestId('mini-bar-mic');
        expect(root).toContainElement(mic);

        fireEvent.mouseEnter(mic);
        await act(async () => {
            jest.advanceTimersByTime(400);
        });
        expect(hostCalls).toHaveLength(0);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Mute');
        expect(document.getElementById('opentalk')).toBe(root);
        expect(root).toContainElement(screen.getByTestId('mini-bar'));

        fireEvent.mouseLeave(mic);
        expect(screen.queryByRole('tooltip')).toBeNull();

        fireEvent.focus(mic);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Mute');
        expect(hostCalls).toHaveLength(0);
        expect(document.getElementById('opentalk')).toBe(root);

        await act(async () => {
            unmount();
        });
    });

    it('mounts a single fresh root after a plugin is re-enabled', async () => {
        let unmount!: () => void;
        await act(async () => {
            unmount = mountSessionRoot(makeStore());
        });
        await act(async () => {
            unmount();
        });
        await act(async () => {
            unmount = mountSessionRoot(makeStore());
        });

        expect(document.querySelectorAll('#opentalk')).toHaveLength(1);
        expect(screen.getAllByTestId('mini-bar')).toHaveLength(1);
        expect(screen.getAllByTestId('audio-renderer')).toHaveLength(1);

        await act(async () => {
            unmount();
        });
    });

    it('replaces a root element left behind by an earlier mount', async () => {
        const stale = document.createElement('div');
        stale.id = 'opentalk';
        document.body.appendChild(stale);

        let unmount!: () => void;
        await act(async () => {
            unmount = mountSessionRoot(makeStore());
        });

        expect(document.querySelectorAll('#opentalk')).toHaveLength(1);
        expect(document.getElementById('opentalk')).not.toBe(stale);
        expect(screen.getAllByTestId('mini-bar')).toHaveLength(1);

        await act(async () => {
            unmount();
        });
    });
});

describe('mountPopoutNoticeRoot', () => {
    afterEach(() => {
        document.getElementById('opentalk-notices')?.remove();
        document.getElementById('opentalk')?.remove();
        delete window.WebappUtils;
        jest.useRealTimers();
    });

    it('mounts only the notice stack into a root separate from the session root', async () => {
        let unmount!: () => void;
        await act(async () => {
            unmount = mountPopoutNoticeRoot(makeStore());
        });

        const root = document.getElementById('opentalk-notices');
        expect(root).toHaveClass('ot-root');
        expect(document.getElementById('opentalk')).toBeNull();
        expect(screen.getAllByTestId('notice-stack')).toHaveLength(1);
        expect(root).toContainElement(screen.getByTestId('notice-stack'));
        for (const testId of SESSION_SURFACES.filter((id) => id !== 'notice-stack')) {
            expect(screen.queryByTestId(testId)).toBeNull();
        }

        await act(async () => {
            unmount();
        });
        expect(document.getElementById('opentalk-notices')).toBeNull();
        expect(screen.queryByTestId('notice-stack')).toBeNull();
    });

    it('uses the fallback tooltip and stays mounted when the host publishes WithTooltip', async () => {
        const hostCalls: WithTooltipProps[] = [];
        function HostWithTooltip(props: WithTooltipProps): ReactElement {
            hostCalls.push(props);
            throw new Error('[React Intl] Could not find required `intl` object');
        }
        window.WebappUtils = {components: {WithTooltip: HostWithTooltip}};
        jest.useFakeTimers();

        let unmount!: () => void;
        await act(async () => {
            unmount = mountPopoutNoticeRoot(makeStore());
        });

        const dismiss = screen.getByTestId('notice-stack-dismiss');
        fireEvent.mouseEnter(dismiss);
        await act(async () => {
            jest.advanceTimersByTime(400);
        });
        expect(hostCalls).toHaveLength(0);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Dismiss');
        expect(document.getElementById('opentalk-notices')).not.toBeNull();

        await act(async () => {
            unmount();
        });
    });

    it('replaces a popout notice root left behind by an earlier mount', async () => {
        const stale = document.createElement('div');
        stale.id = 'opentalk-notices';
        document.body.appendChild(stale);

        let unmount!: () => void;
        await act(async () => {
            unmount = mountPopoutNoticeRoot(makeStore());
        });

        expect(document.querySelectorAll('#opentalk-notices')).toHaveLength(1);
        expect(document.getElementById('opentalk-notices')).not.toBe(stale);
        expect(screen.getAllByTestId('notice-stack')).toHaveLength(1);

        await act(async () => {
            unmount();
        });
    });
});

describe('registerCallHostComponents', () => {
    it('registers the post type, the call button and the channel toast in the host slots', () => {
        const registerPostTypeComponent = jest.fn();
        const registerCallButtonAction = jest.fn();
        const registerChannelToastComponent = jest.fn();
        const registry = {registerPostTypeComponent, registerCallButtonAction, registerChannelToastComponent} as unknown as PluginRegistry;
        const store = makeStore();

        registerCallHostComponents(registry, store);

        expect(registerPostTypeComponent).toHaveBeenCalledWith('custom_opentalk_meeting', PostTypeMeeting);
        const action = jest.mocked(startMeetingAction).mock.results[0].value;
        expect(registerCallButtonAction).toHaveBeenCalledWith(CallButton, CallButtonDropdown, action, CallButtonIcon, CallButtonText);
        expect(registerChannelToastComponent).toHaveBeenCalledWith(ChannelCallToast);
        expect(isChannelToastHosted()).toBe(true);
    });

    it('leaves the channel toast to the notice column when the host lacks the internal slot', () => {
        const registerPostTypeComponent = jest.fn();
        const registerCallButtonAction = jest.fn();
        const registry = {registerPostTypeComponent, registerCallButtonAction} as unknown as PluginRegistry;
        const store = makeStore();

        registerCallHostComponents(registry, store);

        expect(isChannelToastHosted()).toBe(false);
    });
});
