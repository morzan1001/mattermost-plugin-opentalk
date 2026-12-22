import type {ComponentType, ReactElement, ReactNode} from 'react';
import type {Reducer} from 'redux';

import type {AdminConfig} from '@mattermost/types/config';

// Published from Mattermost 12.2.0 (webapp/channels/src/plugins/published_components.ts); absent on 12.0/12.1.
// children is cloned with a ref and interaction props, so it must be a DOM element or forward both.
export interface PublishedWithTooltipProps {
    title: ReactNode;
    hint?: ReactNode;
    id?: string;
    isVertical?: boolean;
    className?: string;
    disabled?: boolean;
    children: ReactElement;
}

// shortcut and forcedPlacement are not in PublishedWithTooltipProps, but 12.2 publishes the real
// WithTooltip component, which reads them.
export interface WithTooltipProps extends PublishedWithTooltipProps {
    shortcut?: {default: Array<string | {id: string; defaultMessage?: string}>; mac?: Array<string | {id: string; defaultMessage?: string}>};
    forcedPlacement?: 'top' | 'bottom' | 'left' | 'right';
}

export interface WebappUtils {
    components?: {
        WithTooltip?: ComponentType<WithTooltipProps>;
    };
}

declare global {
    interface Window {
        WebappUtils?: WebappUtils;
    }
}

// The props Mattermost 12 passes to a custom System Console setting (schema_admin_settings.tsx) that this plugin reads.
export interface AdminConsoleCustomSettingProps {
    id: string;
    config: Partial<AdminConfig>;
}

// The part of Mattermost 12's webapp/channels/src/plugins/registry.ts this plugin uses.
export interface PluginRegistry {
    registerChannelHeaderButtonAction: (icon: ReactNode, action: (channel?: {id: string}) => void, dropdownText: string, tooltipText: string) => string;
    registerPostTypeComponent: <TPost>(typeName: string, component: ComponentType<{post: TPost}>) => string;
    registerWebSocketEventHandler: <TData>(event: string, handler: (msg: {data: TData; broadcast: {user_id: string; channel_id: string}}) => void) => void;
    registerReducer: (reducer: Reducer) => void;
    registerRootComponent: (component: ComponentType) => string;
    registerReconnectHandler: (handler: () => void) => void;
    unregisterComponent: (componentId: string) => void;
    registerUserSettings: (setting: {
        id: string;
        uiName: string;
        icon?: string;
        sections: Array<{title: string; component: ComponentType}>;
    }) => void;
    registerAdminConsoleCustomSetting: (key: string, component: ComponentType<AdminConsoleCustomSettingProps>, options: {showTitle: boolean}) => void;
}
