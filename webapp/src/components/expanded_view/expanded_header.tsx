import type React from 'react';
import {useSelector} from 'react-redux';

import './component.css';

import {LayoutSwitcher} from './layout_switcher';

import {FULLSCREEN_SHORTCUT, PANEL_SHORTCUT} from '../../hooks/use_call_shortcuts';
import type {LayoutMode} from '../../hooks/use_layout_mode';
import {useMeetingDuration} from '../../hooks/use_meeting_duration';
import {useT} from '../../util/i18n';
import {selectSessionChannelDisplayName, selectJoinedAt, selectParticipantsById, selectScreenSharerId, selectSession} from '../../util/selectors';
import {mutedButtonStyle} from '../controls_bar/component';
import {Icon} from '../ui/icon';
import {Tooltip} from '../ui/tooltip';

export interface ExpandedHeaderProps {
    mode: LayoutMode;
    onModeChange: (mode: LayoutMode) => void;
    panelOpen: boolean;
    onTogglePanel: () => void;
    isFullscreen: boolean;
    onToggleFullscreen: () => void;
    titleId?: string;
}

export const ExpandedHeader: React.FC<ExpandedHeaderProps> = ({mode, onModeChange, panelOpen, onTogglePanel, isFullscreen, onToggleFullscreen, titleId}) => {
    const t = useT();
    const channelName = useSelector(selectSessionChannelDisplayName);
    const {participantCount} = useSelector(selectSession);
    const joinedAt = useSelector(selectJoinedAt);
    const sharerId = useSelector(selectScreenSharerId);
    const byId = useSelector(selectParticipantsById);
    const duration = useMeetingDuration(joinedAt);
    const sharerName = sharerId ? byId[sharerId]?.displayName : undefined;

    const panelLabel = panelOpen ? t({de: 'Teilnehmerliste ausblenden', en: 'Hide participant list'}) : t({de: 'Teilnehmerliste einblenden', en: 'Show participant list'});
    const fullscreenLabel = isFullscreen ? t({de: 'Vollbild beenden', en: 'Exit full screen'}) : t({de: 'Vollbild', en: 'Full screen'});

    return (
        <div className='ot-expanded-header'>
            <span
                id={titleId}
                className='ot-expanded-header__title'
            >
                {channelName || t({de: 'OpenTalk-Anruf', en: 'OpenTalk call'})}
            </span>
            <span className='ot-expanded-header__meta'>
                {`${participantCount} ${t({de: 'Teilnehmer', en: participantCount === 1 ? 'participant' : 'participants'})}`}
            </span>
            {duration && <span className='ot-expanded-header__meta'>{duration}</span>}
            {sharerName && (
                <span
                    data-testid='expanded-header-sharing'
                    className='ot-expanded-header__meta ot-expanded-header__sharing'
                >
                    {`${sharerName} ${t({de: 'teilt den Bildschirm', en: 'is sharing their screen'})}`}
                </span>
            )}

            <div className='ot-expanded-header__layout'>
                <LayoutSwitcher
                    mode={mode}
                    onChange={onModeChange}
                />
            </div>

            <Tooltip
                title={panelLabel}
                shortcut={PANEL_SHORTCUT}
            >
                <button
                    type='button'
                    data-testid='expanded-header-panel-toggle'
                    className='ot-expanded-header__button'
                    style={mutedButtonStyle}
                    onClick={onTogglePanel}
                    aria-label={panelLabel}
                    aria-expanded={panelOpen}
                    aria-controls={panelOpen ? 'participant-panel' : undefined}
                >
                    <Icon
                        name='account-multiple-outline'
                        size={20}
                    />
                </button>
            </Tooltip>

            <Tooltip
                title={fullscreenLabel}
                shortcut={FULLSCREEN_SHORTCUT}
            >
                <button
                    type='button'
                    data-testid='expanded-header-fullscreen-toggle'
                    className='ot-expanded-header__button'
                    style={mutedButtonStyle}
                    onClick={onToggleFullscreen}
                    aria-label={fullscreenLabel}
                >
                    {isFullscreen ? (
                        <Icon
                            name='arrow-collapse'
                            size={20}
                        />
                    ) : (
                        <Icon
                            name='arrow-expand-all'
                            size={20}
                        />
                    )}
                </button>
            </Tooltip>
        </div>
    );
};
