jest.mock('./components/user_settings_section/component', () => ({
    OpenTalkSettingsSection: () => null,
}));
jest.mock('./components/user_settings_section/connection_section', () => ({
    ConnectionSettingsSection: () => null,
}));

import {OpenTalkSettingsSection} from './components/user_settings_section/component';
import {ConnectionSettingsSection} from './components/user_settings_section/connection_section';
import {registerOpenTalkUserSettings} from './user_settings';

describe('registerOpenTalkUserSettings', () => {
    it('calls registerUserSettings once with the plugin id and a custom component section', () => {
        const registerUserSettings = jest.fn();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const registry = {registerUserSettings} as any;

        registerOpenTalkUserSettings(registry);

        expect(registerUserSettings).toHaveBeenCalledTimes(1);
        const arg = registerUserSettings.mock.calls[0][0];
        expect(arg.id).toBe('com.github.morzan1001.mattermost-plugin-opentalk');
        expect(arg.sections.map((section: {component: unknown}) => section.component)).toEqual([ConnectionSettingsSection, OpenTalkSettingsSection]);
        expect(arg.sections[0].settings).toBeUndefined();
    });
});
