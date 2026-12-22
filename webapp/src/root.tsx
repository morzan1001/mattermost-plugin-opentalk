import type {ReactElement} from 'react';
import {createRoot} from 'react-dom/client';
import {Provider} from 'react-redux';
import type {Action, Store} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import AudioRenderer from './components/audio_renderer/component';
import ChannelCallToast from './components/channel_call_toast/component';
import {setChannelToastHosted} from './components/channel_call_toast/slot';
import {startMeetingAction} from './components/channel_header_button/action';
import CallButton, {CallButtonDropdown, CallButtonIcon, CallButtonText} from './components/channel_header_button/component';
import ConsentPrompt from './components/consent_prompt/component';
import DeviceConnectModal from './components/device_connect/modal';
import ExpandedView from './components/expanded_view/component';
import IncomingCallModal from './components/incoming_call_modal/component';
import MeetingMiniBar from './components/meeting_mini_bar/component';
import NoticeStack from './components/notice_stack/component';
import PostTypeMeeting from './components/post_type_meeting/component';
import ScreenPickerModal from './components/screen_picker_modal/component';
import SwitchCallModal from './components/switch_call_modal/component';
import {LiveRegion} from './components/ui/live_region';
import {HostTooltipScope} from './components/ui/tooltip';
import WaitingRoomPanel from './components/waiting_room_panel/component';
import type {PluginRegistry} from './types/mattermost-webapp';

const ROOT_ID = 'opentalk';
const POPOUT_NOTICE_ROOT_ID = 'opentalk-notices';

// Host slots that render inside channel views; every other call surface is mounted by mountSessionRoot.
export function registerCallHostComponents(registry: PluginRegistry, store: Store<GlobalState, Action>): void {
    registry.registerPostTypeComponent('custom_opentalk_meeting', PostTypeMeeting);
    registry.registerCallButtonAction(
        CallButton,
        CallButtonDropdown,
        startMeetingAction(store),
        CallButtonIcon,
        CallButtonText,
    );

    // INTERNAL host API: older Mattermost builds lack it and NoticeStack keeps the toast in its column.
    if (typeof registry.registerChannelToastComponent === 'function') {
        registry.registerChannelToastComponent(ChannelCallToast);
        setChannelToastHosted(true);
    } else {
        setChannelToastHosted(false);
    }
}

function RingSurface(): ReactElement {
    return (
        <>
            <IncomingCallModal/>
            <SwitchCallModal/>
        </>
    );
}

function SessionSurfaces(): ReactElement {
    return (
        <>
            <LiveRegion/>
            <AudioRenderer/>
            <MeetingMiniBar/>
            <ExpandedView/>
            <RingSurface/>
            <ScreenPickerModal/>
            <WaitingRoomPanel/>
            <ConsentPrompt/>
            <DeviceConnectModal/>
            <NoticeStack/>
        </>
    );
}

function mountBodyRoot(id: string, store: Store<GlobalState, Action>, surfaces: ReactElement): () => void {
    document.getElementById(id)?.remove();
    const el = document.createElement('div');
    el.id = id;
    el.className = 'ot-root';
    document.body.appendChild(el);
    const root = createRoot(el);
    root.render(
        <Provider store={store}>
            <HostTooltipScope allowHost={false}>
                {surfaces}
            </HostTooltipScope>
        </Provider>,
    );
    return () => {
        root.unmount();
        el.remove();
    };
}

// One body-level root stays mounted across product switches, so a call keeps its audio and controls.
export function mountSessionRoot(store: Store<GlobalState, Action>): () => void {
    return mountBodyRoot(ROOT_ID, store, <SessionSurfaces/>);
}

// A popout has its own store and JS realm; it renders notices only, never the call surfaces.
export function mountPopoutNoticeRoot(store: Store<GlobalState, Action>): () => void {
    return mountBodyRoot(POPOUT_NOTICE_ROOT_ID, store, <NoticeStack/>);
}
