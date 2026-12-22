import type React from 'react';
import {useEffect, useId, useState} from 'react';
import {useStore, useSelector} from 'react-redux';

import {activeConferenceRoomID, startConferenceConnection, switchConference} from '../../conference/controller';
import {useT, type Translatable} from '../../util/i18n';
import {isPopoutWindow} from '../../util/popouts';
import {selectCurrentDisplayName, selectRoomID} from '../../util/selectors';
import {callEntryBlockText} from '../channel_header_button/action';
import {Icon} from '../ui/icon';
import {announce} from '../ui/live_region';
import {Tooltip} from '../ui/tooltip';

interface PostProps {
    room_id: string;
    host_username: string;
    host_display_name?: string;
    frontend_url: string;
    status: 'STARTED' | 'ENDED' | 'MISSED';
    started_at: number;
    ended_at?: number;
    duration_seconds?: number;
    dial_in_number?: string;
    dial_in_id?: string;
    dial_in_pin?: string;
}

interface Props {
    post: {
        id: string;
        channel_id?: string;
        props: PostProps;
    };
}

const formatDuration = (seconds: number): string => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
};

const cardStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    width: 'min(600px, 100%)',
    maxWidth: '100%',
    boxSizing: 'border-box',
    border: 'var(--border-default)',
    borderRadius: 'var(--ot-radius-s)',
    background: 'var(--ot-surface)',
    color: 'var(--ot-text)',
};

const paddedCardStyle: React.CSSProperties = {
    ...cardStyle,
    padding: 16,
    gap: 12,
};

const headerStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
};

const discStyle = (live: boolean, size: number): React.CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: size,
    height: size,
    borderRadius: '50%',
    flexShrink: 0,
    background: live ? 'var(--ot-accent-live-bg)' : 'var(--ot-hover-bg)',
    color: live ? 'var(--ot-accent-live-fg)' : 'var(--ot-icon-color)',
});

const titleColumnStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    flex: '1 1 auto',
    minWidth: 0,
};

const titleStyle: React.CSSProperties = {
    fontSize: 16,
    lineHeight: '24px',
    fontWeight: 600,
    overflowWrap: 'anywhere',
};

const metaStyle: React.CSSProperties = {
    fontSize: 12,
    lineHeight: '16px',
    fontWeight: 400,
    color: 'var(--ot-text-secondary)',
    overflowWrap: 'anywhere',
};

const badgeStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '2px 8px',
    borderRadius: 'var(--ot-radius-pill)',
    background: 'rgba(var(--center-channel-color-rgb), 0.12)',
    color: 'var(--ot-text)',
    fontSize: 12,
    lineHeight: '16px',
    fontWeight: 600,
    whiteSpace: 'nowrap',
    flexShrink: 0,
};

const badgeDotStyle = (color: string): React.CSSProperties => ({
    width: 6,
    height: 6,
    borderRadius: '50%',
    background: color,
    flexShrink: 0,
});

const bodyStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    minWidth: 0,
};

const dialInStyle: React.CSSProperties = {
    fontFamily: 'var(--ot-font-family-mono)',
    fontSize: 12,
    lineHeight: '16px',
    background: 'var(--ot-tint-4)',
    border: '1px solid var(--ot-border-color)',
    padding: '8px 12px',
    borderRadius: 'var(--ot-radius-s)',
    color: 'var(--ot-text)',
    overflowWrap: 'anywhere',
};

const guestRowStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
};

const guestLabelStyle: React.CSSProperties = {
    flexShrink: 0,
    fontSize: 12,
    lineHeight: '16px',
    color: 'var(--ot-text-secondary)',
};

const guestURLStyle: React.CSSProperties = {
    flex: '1 1 auto',
    minWidth: 0,
    overflowWrap: 'anywhere',
    userSelect: 'all',
    fontFamily: 'var(--ot-font-family-mono)',
    fontSize: 12,
    lineHeight: '16px',
    color: 'var(--ot-text)',
};

const copyButtonStyle: React.CSSProperties = {
    flexShrink: 0,
};

const joinButtonStyle: React.CSSProperties = {
    width: '100%',
    justifyContent: 'center',
};

const joinButtonBlockedStyle: React.CSSProperties = {
    background: 'var(--ot-hover-bg)',
    color: 'var(--ot-text-disabled)',
    opacity: 1,
    cursor: 'not-allowed',
};

const statusLineStyle: React.CSSProperties = {
    fontSize: 14,
    lineHeight: '20px',
    color: 'var(--ot-text-secondary)',
};

// .btn supplies hover, active, transition and focus; these reset its size and centring for a row toggle.
const toggleStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    height: 'auto',
    padding: '8px 16px',
    justifyContent: 'flex-start',
    textAlign: 'left',
    whiteSpace: 'normal',
    borderRadius: 'var(--ot-radius-s)',
    color: 'var(--ot-text)',
};

const toggleHeaderStyle: React.CSSProperties = {
    ...toggleStyle,
    padding: '16px 16px 12px',
};

const toggleTitleStyle: React.CSSProperties = {
    fontSize: 14,
    lineHeight: '20px',
    fontWeight: 600,
    flexShrink: 0,
    color: 'var(--ot-text)',
};

const toggleSummaryStyle: React.CSSProperties = {
    flex: '1 1 auto',
    minWidth: 0,
    fontWeight: 400,
    fontSize: 12,
    lineHeight: '16px',
    color: 'var(--ot-text-secondary)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    textAlign: 'left',
};

const chevronStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    flexShrink: 0,
    color: 'var(--ot-icon-color)',
};

const detailsStyle: React.CSSProperties = {
    padding: '0 16px 16px',
};

const PostTypeMeeting: React.FC<Props> = ({post}) => {
    const store = useStore();
    const t = useT();
    const detailsId = useId();

    const currentDisplayName = useSelector(selectCurrentDisplayName);
    const sessionRoomID = useSelector(selectRoomID);

    const [copied, setCopied] = useState(false);
    const [expanded, setExpanded] = useState(false);

    const p = post.props;
    const isLive = p.status === 'STARTED';
    const durationSeconds = p.duration_seconds ?? 0;
    const hostName = p.host_display_name || `@${p.host_username}`;
    const title = t({de: 'OpenTalk-Anruf', en: 'OpenTalk call'});

    // Popouts do not mount the session surfaces, so a call started there would have no controls or audio.
    const popout = isPopoutWindow();
    const activeRoomID = activeConferenceRoomID() ?? sessionRoomID;

    // Shown, not linked: opening it here would join as a web guest instead of in Mattermost.
    const guestURL = `${p.frontend_url}/room/${p.room_id}`;
    useEffect(() => {
        if (!copied) {
            return undefined;
        }
        const id = window.setTimeout(() => setCopied(false), 2000);
        return () => window.clearTimeout(id);
    }, [copied]);

    const onCopy = () => {
        // Without a secure context there is no clipboard; the address stays selectable for a manual copy.
        navigator.clipboard?.writeText(guestURL).then(() => {
            setCopied(true);
            announce(t({de: 'Kopiert', en: 'Copied'}));
        }, () => {});
    };

    let joinLabel: Translatable = {de: 'Anruf beitreten', en: 'Join call'};
    let joinTooltip: Translatable | undefined;
    let joinBlocked = false;
    if (popout) {
        joinTooltip = callEntryBlockText('popout');
        joinBlocked = true;
    } else if (activeRoomID === p.room_id) {
        joinLabel = {de: 'Bereits im Anruf', en: 'Already in call'};
        joinTooltip = {de: 'Du bist bereits in einem Anruf', en: 'You are already in a call'};
        joinBlocked = true;
    } else if (activeRoomID !== undefined) {
        joinLabel = {de: 'Anruf wechseln', en: 'Switch call'};
        joinTooltip = {de: 'Aktuellen Anruf verlassen und diesem beitreten', en: 'Leave the current call and join this one'};
    }

    const onJoin = () => {
        if (joinBlocked) {
            return;
        }
        const channelID = post.channel_id ?? '';
        if (activeRoomID !== undefined) {
            switchConference(p.room_id, channelID, currentDisplayName, store);
            return;
        }
        startConferenceConnection(p.room_id, channelID, currentDisplayName, store);
    };

    let badgeLabel = t({de: 'Live', en: 'Live'});
    let badgeDot = 'var(--ot-accent-live-bg)';
    if (p.status === 'ENDED') {
        badgeLabel = t({de: 'Beendet', en: 'Ended'});
        badgeDot = 'var(--ot-icon-color)';
    } else if (p.status === 'MISSED') {
        badgeLabel = t({de: 'Verpasst', en: 'Missed'});
        badgeDot = 'var(--error-text)';
    }
    const badge = (
        <span style={badgeStyle}>
            <span
                style={badgeDotStyle(badgeDot)}
                aria-hidden='true'
            />
            {badgeLabel}
        </span>
    );

    let metaLine = t({de: `Gestartet von ${hostName}`, en: `Started by ${hostName}`});
    if (isLive) {
        metaLine = t({de: `${hostName} lädt dich zu einem Anruf ein`, en: `${hostName} is inviting you to a call`});
    }

    let statusLine = t({de: 'Verpasster Anruf · niemand ist beigetreten', en: 'Missed call · nobody joined'});
    if (p.status === 'ENDED') {
        statusLine = t({de: 'Anruf beendet', en: 'Call ended'});
        if (durationSeconds > 0) {
            statusLine = `${t({de: 'Anruf beendet · Dauer', en: 'Call ended · Duration'})} ${formatDuration(durationSeconds)}`;
        }
    }

    if (!isLive) {
        return (
            <div
                className={expanded ? 'ot-surface ot-post-card' : 'ot-surface ot-post-card ot-post-card--compact'}
                style={cardStyle}
                data-testid='opentalk-post-card'
            >
                <button
                    type='button'
                    className='btn btn-quaternary ot-post-card__toggle'
                    style={expanded ? toggleHeaderStyle : toggleStyle}
                    aria-expanded={expanded}
                    aria-controls={detailsId}
                    data-testid='opentalk-post-card-toggle'
                    onClick={() => setExpanded((v) => !v)}
                >
                    {expanded ? (
                        <>
                            <span style={discStyle(false, 40)}>
                                <Icon
                                    name='video-outline'
                                    size={20}
                                />
                            </span>
                            <span style={titleColumnStyle}>
                                <span style={titleStyle}>{title}</span>
                                <span style={metaStyle}>{metaLine}</span>
                            </span>
                            {badge}
                            <span style={chevronStyle}>
                                <Icon
                                    name='chevron-up'
                                    size={16}
                                />
                            </span>
                        </>
                    ) : (
                        <>
                            <span style={discStyle(false, 32)}>
                                <Icon
                                    name='video-outline'
                                    size={16}
                                />
                            </span>
                            <span style={toggleTitleStyle}>{title}</span>
                            <span style={toggleSummaryStyle}>{statusLine}</span>
                            <span style={chevronStyle}>
                                <Icon
                                    name='chevron-down'
                                    size={16}
                                />
                            </span>
                        </>
                    )}
                </button>
                {expanded && (
                    <div
                        id={detailsId}
                        style={detailsStyle}
                    >
                        <div style={statusLineStyle}>{statusLine}</div>
                    </div>
                )}
            </div>
        );
    }

    const joinButton = (
        <button
            type='button'
            className='btn btn-primary'
            style={joinBlocked ? {...joinButtonStyle, ...joinButtonBlockedStyle} : joinButtonStyle}
            aria-disabled={joinBlocked ? true : undefined}
            onClick={onJoin}
        >
            <Icon
                name='video-outline'
                size={16}
            />
            <span>{t(joinLabel)}</span>
        </button>
    );

    return (
        <div
            className='ot-surface ot-post-card'
            style={paddedCardStyle}
            data-testid='opentalk-post-card'
        >
            <div style={headerStyle}>
                <span style={discStyle(true, 40)}>
                    <Icon
                        name='video-outline'
                        size={20}
                    />
                </span>
                <div style={titleColumnStyle}>
                    <span style={titleStyle}>{title}</span>
                    <span style={metaStyle}>{metaLine}</span>
                </div>
                {badge}
            </div>
            <div style={bodyStyle}>
                {p.dial_in_number && (
                    <div style={dialInStyle}>
                        {`${t({de: 'Telefon', en: 'Phone'})} ${p.dial_in_number} · ${t({de: 'Konferenz-ID', en: 'Conference ID'})} ${p.dial_in_id} · PIN ${p.dial_in_pin}`}
                    </div>
                )}
                <div style={guestRowStyle}>
                    <span style={guestLabelStyle}>{t({de: 'Link für Gäste', en: 'Guest link'})}</span>
                    <span style={guestURLStyle}>{guestURL}</span>
                    <Tooltip title={t({de: 'Link für Gäste kopieren', en: 'Copy guest link'})}>
                        <button
                            type='button'
                            className='btn btn-tertiary btn-sm'
                            style={copyButtonStyle}
                            onClick={onCopy}
                        >
                            {copied ? t({de: 'Kopiert', en: 'Copied'}) : t({de: 'Kopieren', en: 'Copy'})}
                        </button>
                    </Tooltip>
                </div>
                {joinTooltip ? (
                    <Tooltip title={t(joinTooltip)}>
                        {joinButton}
                    </Tooltip>
                ) : joinButton}
            </div>
        </div>
    );
};

export default PostTypeMeeting;
