import type React from 'react';
import {useEffect, useState} from 'react';
import {useStore, useSelector} from 'react-redux';

import {startConferenceConnection} from '../../conference/controller';
import {useT} from '../../util/i18n';
import {selectCurrentDisplayName, selectSessionStatus} from '../../util/selectors';
import {Icon} from '../ui/icon';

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

const opentalkTeal = '#00B59C';
const opentalkTealDark = '#008F7A';

const cardStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'row',
    maxWidth: 480,
    border: '1px solid rgba(63, 67, 80, 0.12)',
    borderRadius: 10,
    background: 'var(--center-channel-bg, white)',
    overflow: 'hidden',
    fontFamily: 'inherit',
};

const accentStripeStyle: React.CSSProperties = {
    width: 4,
    background: opentalkTeal,
    flexShrink: 0,
};

const innerStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    flex: 1,
    minWidth: 0,
};

const headerStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '12px 16px 8px',
    color: 'var(--center-channel-color, #3f4350)',
};

const logoBadgeStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 32,
    height: 32,
    borderRadius: 8,
    background: 'rgba(0, 181, 156, 0.12)',
    color: opentalkTealDark,
    flexShrink: 0,
};

const bodyStyle: React.CSSProperties = {
    padding: '0 16px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
};

const dialinStyle: React.CSSProperties = {
    fontSize: 12,
    fontFamily: 'ui-monospace, SFMono-Regular, monospace',
    background: 'rgba(63, 67, 80, 0.05)',
    padding: '6px 10px',
    borderRadius: 6,
    color: 'var(--center-channel-color, #3f4350)',
};

const guestLinkStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 12,
    color: 'rgba(63, 67, 80, 0.7)',
};

const guestURLStyle: React.CSSProperties = {
    flex: 1,
    minWidth: 0,
    overflowWrap: 'anywhere',
    userSelect: 'all',
    fontFamily: 'ui-monospace, SFMono-Regular, monospace',
};

const copyButtonStyle: React.CSSProperties = {
    flexShrink: 0,
    background: 'transparent',
    border: '1px solid rgba(63, 67, 80, 0.24)',
    borderRadius: 4,
    padding: '2px 8px',
    fontSize: 12,
    color: 'var(--center-channel-color, #3f4350)',
    cursor: 'pointer',
};

const joinButtonStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    padding: '10px 16px',
    background: opentalkTeal,
    color: 'white',
    border: 'none',
    borderRadius: 8,
    fontSize: 14,
    fontWeight: 600,
    letterSpacing: 0.2,
    cursor: 'pointer',
    transition: 'background 120ms',
    marginTop: 2,
};

const joinButtonDisabledStyle: React.CSSProperties = {
    ...joinButtonStyle,
    background: 'rgba(63, 67, 80, 0.16)',
    color: 'rgba(63, 67, 80, 0.5)',
    cursor: 'not-allowed',
};

const statusBadgeBase: React.CSSProperties = {
    marginLeft: 'auto',
    fontSize: 11,
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    padding: '3px 8px',
    borderRadius: 999,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
};

const livePulse: React.CSSProperties = {
    width: 6,
    height: 6,
    borderRadius: '50%',
    background: opentalkTeal,
    boxShadow: '0 0 0 0 rgba(0, 181, 156, 0.7)',
};

const PostTypeMeeting: React.FC<Props> = ({post}) => {
    const store = useStore();
    const t = useT();

    const currentDisplayName = useSelector(selectCurrentDisplayName);
    const sessionStatus = useSelector(selectSessionStatus);

    const p = post.props;
    const durationSeconds = p.duration_seconds ?? 0;
    const inMeetingAlready = sessionStatus !== 'idle';

    // Shown, not linked: opening it here would join as a web guest instead of in Mattermost.
    const guestURL = `${p.frontend_url}/room/${p.room_id}`;
    const [copied, setCopied] = useState(false);
    useEffect(() => {
        if (!copied) {
            return undefined;
        }
        const id = window.setTimeout(() => setCopied(false), 2000);
        return () => window.clearTimeout(id);
    }, [copied]);
    const onCopy = () => {
        // Without a secure context there is no clipboard; the address stays selectable for a manual copy.
        navigator.clipboard?.writeText(guestURL).then(() => setCopied(true), () => {});
    };

    const onJoin = () => {
        if (inMeetingAlready) {
            return;
        }
        const channelID = post.channel_id ?? '';
        startConferenceConnection(p.room_id, channelID, currentDisplayName, store);
    };

    let statusBadge: React.ReactNode = null;
    if (p.status === 'STARTED') {
        statusBadge = (
            <span style={{...statusBadgeBase, background: 'rgba(0, 181, 156, 0.14)', color: opentalkTealDark}}>
                <span style={livePulse}/>
                {t({de: 'Live', en: 'Live'})}
            </span>
        );
    } else if (p.status === 'ENDED') {
        statusBadge = (
            <span style={{...statusBadgeBase, background: 'rgba(63, 67, 80, 0.08)', color: 'rgba(63, 67, 80, 0.7)'}}>
                {t({de: 'Beendet', en: 'Ended'})}
            </span>
        );
    } else if (p.status === 'MISSED') {
        statusBadge = (
            <span style={{...statusBadgeBase, background: 'rgba(227, 53, 76, 0.12)', color: '#b32a3e'}}>
                {t({de: 'Verpasst', en: 'Missed'})}
            </span>
        );
    }

    return (
        <div style={cardStyle}>
            <div style={accentStripeStyle}/>
            <div style={innerStyle}>
                <div style={headerStyle}>
                    <span style={logoBadgeStyle}>
                        <Icon
                            name='video-outline'
                            size={16}
                        />
                    </span>
                    <div style={{display: 'flex', flexDirection: 'column', lineHeight: 1.25, minWidth: 0}}>
                        <span style={{fontSize: 14, fontWeight: 600}}>{t({de: 'OpenTalk-Meeting', en: 'OpenTalk meeting'})}</span>
                        <span style={{fontSize: 12, opacity: 0.6}}>
                            <strong style={{fontWeight: 600}}>{`@${p.host_username}`}</strong>
                            {t({de: ' lädt ein', en: ' is inviting'})}
                        </span>
                    </div>
                    {statusBadge && <div style={{marginLeft: 'auto'}}>{statusBadge}</div>}
                </div>
                <div style={bodyStyle}>
                    {p.dial_in_number && (
                        <div style={dialinStyle}>
                            {`${t({de: 'Telefon', en: 'Phone'})} ${p.dial_in_number} · ${t({de: 'Konferenz-ID', en: 'Conference ID'})} ${p.dial_in_id} · PIN ${p.dial_in_pin}`}
                        </div>
                    )}

                    {p.status === 'STARTED' && (
                        <div style={guestLinkStyle}>
                            <span style={{flexShrink: 0}}>{t({de: 'Link für Gäste:', en: 'Guest link:'})}</span>
                            <span style={guestURLStyle}>{guestURL}</span>
                            <button
                                type='button'
                                onClick={onCopy}
                                style={copyButtonStyle}
                                aria-label={t({de: 'Link für Gäste kopieren', en: 'Copy guest link'})}
                            >
                                {copied ? t({de: 'Kopiert', en: 'Copied'}) : t({de: 'Kopieren', en: 'Copy'})}
                            </button>
                        </div>
                    )}

                    {p.status === 'STARTED' && (
                        <button
                            type='button'
                            onClick={onJoin}
                            style={inMeetingAlready ? joinButtonDisabledStyle : joinButtonStyle}
                            disabled={inMeetingAlready}
                            title={inMeetingAlready ? t({de: 'Du bist bereits in einem Meeting', en: 'You are already in a meeting'}) : t({de: 'Meeting beitreten', en: 'Join meeting'})}
                        >
                            <Icon
                                name='video-outline'
                                size={16}
                            />
                            <span>{inMeetingAlready ? t({de: 'Bereits im Meeting', en: 'Already in meeting'}) : t({de: 'Meeting beitreten', en: 'Join meeting'})}</span>
                        </button>
                    )}

                    {p.status === 'ENDED' && durationSeconds > 0 && (
                        <div style={{fontSize: 13, color: 'rgba(63, 67, 80, 0.7)'}}>
                            {`${t({de: 'Meeting beendet · Dauer', en: 'Meeting ended · Duration'})} ${formatDuration(durationSeconds)}`}
                        </div>
                    )}

                    {p.status === 'MISSED' && (
                        <div style={{fontSize: 13, color: 'rgba(63, 67, 80, 0.7)'}}>
                            {t({de: 'Meeting verpasst · niemand ist beigetreten', en: 'Meeting missed · nobody joined'})}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default PostTypeMeeting;
