import type React from 'react';

import './component.css';

import {LAYOUT_SHORTCUTS, useCallShortcutsEnabled} from '../../hooks/use_call_shortcuts';
import type {LayoutMode} from '../../hooks/use_layout_mode';
import {useT} from '../../util/i18n';
import {Tooltip} from '../ui/tooltip';

export interface LayoutSwitcherProps {
    mode: LayoutMode;
    onChange: (mode: LayoutMode) => void;
}

const MODES: LayoutMode[] = ['speaker', 'grid', 'screen-focus'];

export const LayoutSwitcher: React.FC<LayoutSwitcherProps> = ({mode, onChange}) => {
    const t = useT();
    const shortcutsEnabled = useCallShortcutsEnabled();

    const labels: Record<LayoutMode, string> = {
        speaker: t({de: 'Sprecher', en: 'Speaker'}),
        grid: t({de: 'Raster', en: 'Grid'}),
        'screen-focus': t({de: 'Bildschirm', en: 'Screen'}),
    };

    return (
        <div
            className='ot-layout-switcher'
            role='group'
            aria-label={t({de: 'Layout', en: 'Layout'})}
        >
            {MODES.map((btnMode) => {
                const active = btnMode === mode;
                return (
                    <Tooltip
                        key={btnMode}
                        title={labels[btnMode]}
                        shortcut={shortcutsEnabled ? LAYOUT_SHORTCUTS[btnMode] : undefined}
                    >
                        <button
                            type='button'
                            data-testid={`layout-switcher-${btnMode}`}
                            className={active ? 'ot-layout-switcher__button ot-layout-switcher__button--active' : 'ot-layout-switcher__button'}
                            aria-pressed={active}
                            onClick={() => onChange(btnMode)}
                        >
                            {labels[btnMode]}
                        </button>
                    </Tooltip>
                );
            })}
        </div>
    );
};
