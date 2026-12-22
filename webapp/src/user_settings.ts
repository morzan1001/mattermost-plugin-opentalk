import {OpenTalkSettingsSection} from './components/user_settings_section/component';
import {ConnectionSettingsSection} from './components/user_settings_section/connection_section';
import manifest from './manifest';
import type {PluginRegistry} from './types/mattermost-webapp';
import {t} from './util/i18n';

export function registerOpenTalkUserSettings(registry: PluginRegistry): void {
    registry.registerUserSettings({
        id: manifest.id,
        uiName: 'OpenTalk',
        icon: 'icon-phone-outline',
        sections: [
            {
                title: t({de: 'OpenTalk-Konto', en: 'OpenTalk account'}),
                component: ConnectionSettingsSection,
            },
            {
                title: t({de: 'Anrufe', en: 'Calls'}),
                component: OpenTalkSettingsSection,
            },
        ],
    });
}
