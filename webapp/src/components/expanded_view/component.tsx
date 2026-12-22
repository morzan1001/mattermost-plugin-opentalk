import type React from 'react';
import {useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import ReactDOM from 'react-dom';
import {useDispatch, useSelector} from 'react-redux';

import './component.css';

import {ExpandedHeader} from './expanded_header';
import {GridLayout} from './grid_layout';
import {ParticipantPanel} from './participant_panel';
import {ScreenFocusLayout} from './screen_focus_layout';
import {SpeakerLayout} from './speaker_layout';

import {leaveActiveConference, endActiveMeeting, lowerAllHands, resetHand, toggleMic, toggleCam, toggleScreenShare, raiseLocalHand, lowerLocalHand} from '../../conference/controller';
import {useAutoHide} from '../../hooks/use_auto_hide';
import {CALL_SHORTCUTS, useCallShortcuts, useCallShortcutsEnabled} from '../../hooks/use_call_shortcuts';
import {useEscapeLayer} from '../../hooks/use_escape_layer';
import {useFocusTrap} from '../../hooks/use_focus_trap';
import {useFullscreen} from '../../hooks/use_fullscreen';
import {useLayoutMode} from '../../hooks/use_layout_mode';
import {useIsNarrowViewport, usePanelOpen} from '../../hooks/use_panel_open';
import type {ParticipantInfo} from '../../store/slice_participants';
import type {SessionStatus} from '../../store/slice_session';
import {setExpanded} from '../../store/slice_session';
import {useT} from '../../util/i18n';
import {selectIsExpanded, selectIsHost, selectIsRoomOwner, selectLocalParticipantId, selectSessionStatus, selectParticipantOrder, selectParticipantsById, selectSessionChannelType} from '../../util/selectors';
import {ControlsBar} from '../controls_bar/component';
import {LeaveCallModal} from '../leave_call_modal';
import {Icon} from '../ui/icon';
import {announce} from '../ui/live_region';
import {Tooltip} from '../ui/tooltip';

export const FALLBACK_DARK_BG = '#0c1018';

function parseCssColor(value: string): [number, number, number] | null {
    const trimmed = value.trim();
    if (!trimmed) {
        return null;
    }
    const hex = (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i).exec(trimmed);
    if (hex) {
        const digits = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
        return [parseInt(digits.slice(0, 2), 16), parseInt(digits.slice(2, 4), 16), parseInt(digits.slice(4, 6), 16)];
    }
    const rgb = (/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i).exec(trimmed);
    if (!rgb) {
        return null;
    }
    const channels = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    if (channels.some((channel) => channel > 255)) {
        return null;
    }
    return channels as [number, number, number];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) {
        return [0, 0, l];
    }
    const s = d / (1 - Math.abs((2 * l) - 1));
    let h: number;
    if (max === rn) {
        h = ((gn - bn) / d) % 6;
    } else if (max === gn) {
        h = ((bn - rn) / d) + 2;
    } else {
        h = ((rn - gn) / d) + 4;
    }
    h *= 60;
    if (h < 0) {
        h += 360;
    }
    return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
    const c = (1 - Math.abs((2 * l) - 1)) * s;
    const hPrime = h / 60;
    const x = c * (1 - Math.abs((hPrime % 2) - 1));
    let rgbPrime: [number, number, number];
    if (hPrime < 1) {
        rgbPrime = [c, x, 0];
    } else if (hPrime < 2) {
        rgbPrime = [x, c, 0];
    } else if (hPrime < 3) {
        rgbPrime = [0, c, x];
    } else if (hPrime < 4) {
        rgbPrime = [0, x, c];
    } else if (hPrime < 5) {
        rgbPrime = [x, 0, c];
    } else {
        rgbPrime = [c, 0, x];
    }
    const m = l - (c / 2);
    return rgbPrime.map((channel) => Math.round((channel + m) * 255)) as [number, number, number];
}

// Calls derives its call background from the sidebar colour at HSL lightness 16%.
export function darkBackgroundFromSidebar(sidebarBg: string): string {
    const rgb = parseCssColor(sidebarBg);
    if (!rgb) {
        return FALLBACK_DARK_BG;
    }
    const [h, s] = rgbToHsl(...rgb);
    const [r, g, b] = hslToRgb(h, s, 0.16);
    return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

function readThemeDarkBackground(): string {
    const root = document.documentElement;
    const inline = root.style.getPropertyValue('--sidebar-bg').trim();
    const sidebarBg = inline || window.getComputedStyle(root).getPropertyValue('--sidebar-bg').trim();
    return darkBackgroundFromSidebar(sidebarBg);
}

// Mattermost writes the theme variables as inline styles on <html>; observe them while the view is open.
function useThemeDarkBackground(active: boolean): string {
    const subscribe = useCallback((onChange: () => void) => {
        if (!active) {
            return () => {};
        }
        const observer = new MutationObserver(onChange);
        observer.observe(document.documentElement, {attributes: true, attributeFilter: ['style', 'class']});
        return () => observer.disconnect();
    }, [active]);

    return useSyncExternalStore(subscribe, readThemeDarkBackground, () => FALLBACK_DARK_BG);
}

const ExpandedView: React.FC = () => {
    const t = useT();
    const expanded = useSelector(selectIsExpanded);
    const status = useSelector(selectSessionStatus) as SessionStatus;
    const isHost = useSelector(selectIsHost);
    const isRoomOwner = useSelector(selectIsRoomOwner);
    const channelType = useSelector(selectSessionChannelType);
    const isDM = channelType === 'D' || channelType === 'G';

    const order = useSelector(selectParticipantOrder);
    const byId = useSelector(selectParticipantsById);
    const localParticipantId = useSelector(selectLocalParticipantId);
    const isRaised = localParticipantId ? Boolean(byId[localParticipantId]?.handRaised) : false;
    const raisedParticipants = useMemo<ParticipantInfo[]>(
        () => order.map((id) => byId[id]).filter((p): p is ParticipantInfo => Boolean(p) && p.handRaised === true),
        [order, byId],
    );

    const [mode, setMode] = useLayoutMode();
    const dispatch = useDispatch();
    const [showLeavePrompt, setShowLeavePrompt] = useState(false);
    const collapse = () => {
        setShowLeavePrompt(false);
        dispatch(setExpanded(false));
    };

    const overlayRef = useRef<HTMLDivElement | null>(null);
    const titleId = useId();
    const active = expanded && status === 'connected';
    const [panelOpen, setPanelOpen] = usePanelOpen(active);
    const narrow = useIsNarrowViewport();
    const {isFullscreen, toggle: toggleFullscreen} = useFullscreen(overlayRef);
    const chrome = useAutoHide(active);
    const shortcutsEnabled = useCallShortcutsEnabled();
    const darkBackground = useThemeDarkBackground(active);

    useFocusTrap(active, overlayRef);
    useEscapeLayer(active, collapse);

    const onLeaveClick = () => {
        // Only the room owner can end for everyone; the server end-endpoint
        // authorizes the meeting creator, not mid-call moderators. DM owners end
        // outright -- "leave just for me" would strand an empty room in KV until
        // the reaper, blocking re-rings. Mirrors the mini-bar hangup.
        if (isRoomOwner && isDM) {
            endActiveMeeting();
        } else if (isRoomOwner) {
            setShowLeavePrompt(true);
        } else {
            leaveActiveConference();
        }
    };

    useCallShortcuts(active, {
        onToggleMic: () => toggleMic(),
        onToggleCam: () => toggleCam(),
        onToggleScreen: () => toggleScreenShare(),
        onToggleHand: () => (isRaised ? lowerLocalHand() : raiseLocalHand()),
        onToggleFullscreen: toggleFullscreen,
        onTogglePanel: () => setPanelOpen(!panelOpen),
        onSetLayout: setMode,
        onLeave: onLeaveClick,
    });

    // This root component never unmounts, so a meeting ended from outside would
    // otherwise carry an open prompt into the next call.
    useEffect(() => {
        if (!active) {
            return undefined;
        }
        return () => setShowLeavePrompt(false);
    }, [active]);

    // The mini bar's expand button unmounts while the overlay is open, so focus it again on close.
    const wasActiveRef = useRef(false);
    useEffect(() => {
        if (active) {
            wasActiveRef.current = true;
            return undefined;
        }
        if (!wasActiveRef.current) {
            return undefined;
        }
        wasActiveRef.current = false;
        document.querySelector<HTMLElement>('[data-testid="controls-expand"]')?.focus();
        return undefined;
    }, [active]);

    const announcedRef = useRef<{ids: Set<string>; raised: Set<string>; names: Map<string, string>} | null>(null);
    useEffect(() => {
        if (!active) {
            announcedRef.current = null;
            return;
        }
        const ids = new Set(order);
        const raised = new Set(raisedParticipants.map((p) => p.id));
        const names = new Map(order.map((id) => [id, byId[id]?.displayName || id.slice(0, 8)]));
        const previous = announcedRef.current;
        announcedRef.current = {ids, raised, names};
        if (!previous) {
            return;
        }
        const messages: string[] = [];
        for (const id of order) {
            if (!previous.ids.has(id)) {
                const name = names.get(id) ?? id.slice(0, 8);
                messages.push(t({de: `${name} ist dem Anruf beigetreten`, en: `${name} joined the call`}));
            }
        }
        for (const id of previous.ids) {
            if (!ids.has(id)) {
                const name = previous.names.get(id) ?? id.slice(0, 8);
                messages.push(t({de: `${name} hat den Anruf verlassen`, en: `${name} left the call`}));
            }
        }
        for (const p of raisedParticipants) {
            if (!previous.raised.has(p.id)) {
                const name = names.get(p.id) ?? p.id.slice(0, 8);
                messages.push(t({de: `${name} hat die Hand gehoben`, en: `${name} raised their hand`}));
            }
        }
        if (messages.length > 0) {
            announce(messages.join(' '));
        }
    }, [active, order, byId, raisedParticipants, t]);

    if (!active) {
        return null;
    }

    const chromeClass = (base: string) => `${base} ot-expanded-chrome${chrome.visible ? '' : ' ot-expanded-chrome--hidden'}`;

    return (
        <>
            <div
                ref={overlayRef}
                data-testid='expanded-view'
                className='ot-z-expanded ot-expanded-view'
                role='dialog'
                aria-modal={true}
                aria-labelledby={titleId}
                tabIndex={-1}
            >
                <div
                    className='ot-dark-surface ot-expanded-view__surface'
                    style={{'--ot-dark-bg': darkBackground} as React.CSSProperties}
                >
                    <div
                        className={chromeClass('ot-expanded-view__header')}
                        {...chrome.holdProps}
                    >
                        <ExpandedHeader
                            mode={mode}
                            onModeChange={setMode}
                            panelOpen={panelOpen}
                            onTogglePanel={() => setPanelOpen(!panelOpen)}
                            isFullscreen={isFullscreen}
                            onToggleFullscreen={toggleFullscreen}
                            titleId={titleId}
                        />
                    </div>

                    {raisedParticipants.length > 0 && (
                        <div
                            className={chromeClass('ot-hand-queue')}
                            role='region'
                            aria-labelledby='opentalk-hand-queue-heading'
                            {...chrome.holdProps}
                        >
                            <span
                                className='ot-hand-queue__icon'
                                data-testid='raised-hands-icon'
                                aria-hidden='true'
                            >
                                <Icon
                                    name='hand-right'
                                    size={16}
                                />
                            </span>
                            <h2
                                id='opentalk-hand-queue-heading'
                                className='ot-hand-queue__heading'
                            >
                                {t({de: 'Handhebungen', en: 'Raised hands'})}
                            </h2>
                            <div className='ot-hand-queue__chips'>
                                {raisedParticipants.map((p) => {
                                    const name = p.displayName || p.id.slice(0, 8);
                                    if (!isHost) {
                                        return (
                                            <Tooltip
                                                key={p.id}
                                                title={name}
                                            >
                                                <span
                                                    data-testid={`raised-hand-chip-${p.id}`}
                                                    className='ot-hand-queue__chip'
                                                >
                                                    <span className='ot-hand-queue__chip-label'>{name}</span>
                                                </span>
                                            </Tooltip>
                                        );
                                    }
                                    return (
                                        <Tooltip
                                            key={p.id}
                                            title={name}
                                        >
                                            <button
                                                type='button'
                                                data-testid={`raised-hand-chip-${p.id}`}
                                                className='ot-hand-queue__chip ot-hand-queue__chip--button'
                                                onClick={() => resetHand(p.id)}
                                                aria-label={t({de: `Hand von ${name} senken`, en: `Lower ${name}'s hand`})}
                                            >
                                                <span className='ot-hand-queue__chip-label'>{name}</span>
                                            </button>
                                        </Tooltip>
                                    );
                                })}
                            </div>
                            {isHost && (
                                <button
                                    type='button'
                                    data-testid='raised-hands-lower-all'
                                    className='ot-hand-queue__lower-all'
                                    onClick={() => lowerAllHands()}
                                >
                                    {t({de: 'Alle senken', en: 'Lower all'})}
                                </button>
                            )}
                        </div>
                    )}

                    <div className='ot-expanded-view__stage'>
                        <div className='ot-expanded-view__layouts'>
                            {mode === 'speaker' && <SpeakerLayout/>}
                            {mode === 'grid' && <GridLayout/>}
                            {mode === 'screen-focus' && <ScreenFocusLayout/>}
                        </div>
                        {panelOpen && <ParticipantPanel drawer={narrow}/>}
                    </div>

                    <div
                        className={chromeClass('ot-expanded-view__controls')}
                        {...chrome.holdProps}
                    >
                        <ControlsBar
                            showExpand={false}
                            shortcuts={shortcutsEnabled ? CALL_SHORTCUTS : undefined}
                            onLeave={onLeaveClick}
                            onMinimize={collapse}
                        />
                    </div>
                </div>
            </div>

            {ReactDOM.createPortal(
                <LeaveCallModal
                    open={showLeavePrompt}
                    onClose={() => setShowLeavePrompt(false)}
                    onLeaveOnly={() => {
                        setShowLeavePrompt(false);
                        leaveActiveConference();
                    }}
                    onEndForAll={() => {
                        setShowLeavePrompt(false);
                        endActiveMeeting();
                    }}
                />,

                // Same target as the moderation menu, so their z-order survives the
                // top layer: the fullscreen element hides anything left on the body.
                document.fullscreenElement ?? document.body,
            )}
        </>
    );
};

export default ExpandedView;
