import './styles/index.css';

import manifest from './manifest';
import Plugin from './plugin';

declare global {
    interface Window {
        registerPlugin(pluginId: string, plugin: Plugin): void;
    }
}

window.registerPlugin(manifest.id, new Plugin());
