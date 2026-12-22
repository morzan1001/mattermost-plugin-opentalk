import type React from 'react';
import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {useDispatch, useSelector, useStore} from 'react-redux';

import './panel.css';

import {openBrowserSignIn} from '../../client/connect';
import {cancelDeviceConnect, getDeviceConnect, startDeviceConnect, type DeviceCode} from '../../client/rest';
import {failureReason} from '../../conference/notices';
import type {DeviceConnectEnd} from '../../store/slice_device_connect';
import {noticeSet} from '../../store/slice_notice';
import {useT, type Translatable} from '../../util/i18n';
import {selectDeviceConnectEnded, selectDeviceConnectResyncs, selectOAuthChanges, selectOAuthConnection, selectOAuthEmail} from '../../util/selectors';

// The server's reports since the code was requested tell its outcome apart from earlier ones.
type Phase =
    | {name: 'choose'}
    | {name: 'starting'}
    | {name: 'code'; code: DeviceCode; endedSeq: number; changes: number; resyncs: number}
    | {name: 'failed'; message: string};

const ENDED: Record<DeviceConnectEnd, Translatable> = {
    denied: {de: 'Die Anmeldung wurde abgelehnt.', en: 'The sign-in was declined.'},
    expired: {de: 'Der Code ist abgelaufen.', en: 'The code has expired.'},
    failed: {
        de: 'Die Verbindung mit OpenTalk ist fehlgeschlagen. Wenn das wieder passiert, wende dich an deine Systemadministration.',
        en: 'Connecting to OpenTalk failed. If it happens again, contact your system administrator.',
    },
    identity_mismatch: {
        de: 'Dieses OpenTalk-Konto hat eine andere E-Mail-Adresse als dein Mattermost-Konto. Melde dich mit dem Konto deiner Mattermost-E-Mail-Adresse an.',
        en: 'This OpenTalk account has a different email address than your Mattermost account. Sign in with the account of your Mattermost email address.',
    },
    cancelled: {de: 'Die Anmeldung wurde abgebrochen.', en: 'The sign-in was cancelled.'},
};

function formatRemaining(ms: number): string {
    const seconds = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function cancelCode(): void {
    cancelDeviceConnect().catch((e: unknown) => {
        // eslint-disable-next-line no-console
        console.warn('[opentalk] cancelling the device code failed:', e);
    });
}

interface Props {

    // ConnectMethod 'both': offer the browser sign-in next to the code.
    offerBrowser: boolean;
    onClose: () => void;
}

// Mounted only while shown, so requesting a code on mount cannot happen behind a hidden dialog.
// Unmounting ends a running code: a code nobody sees must not stay approvable.
export const DeviceConnectPanel: React.FC<Props> = ({offerBrowser, onClose}) => {
    const t = useT();
    const dispatch = useDispatch();
    const store = useStore();

    // 0 until the user picks the code; the first attempt shows a code already running for the user.
    const [attempt, setAttempt] = useState(offerBrowser ? 0 : 1);
    const [phase, setPhase] = useState<Phase>(offerBrowser ? {name: 'choose'} : {name: 'starting'});
    const [now, setNow] = useState(Date.now);
    const [copied, setCopied] = useState(false);
    const live = useRef(false);
    const unmounted = useRef(false);

    useEffect(() => {
        if (attempt === 0) {
            return undefined;
        }
        let superseded = false;
        const state = store.getState();
        const seen = {endedSeq: selectDeviceConnectEnded(state)?.seq ?? 0, changes: selectOAuthChanges(state), resyncs: selectDeviceConnectResyncs(state)};
        const request = attempt === 1 ? getDeviceConnect().then((running) => running ?? startDeviceConnect()) : startDeviceConnect();
        request.then((code) => {
            live.current = true;
            if (unmounted.current) {
                cancelCode();
            } else if (!superseded) {
                setNow(Date.now());
                setPhase({name: 'code', code, ...seen});
            }
        }, (err: unknown) => {
            if (!superseded) {
                setPhase({name: 'failed', message: failureReason(err)});
            }
        });
        return () => {
            superseded = true;
        };
    }, [attempt, store]);

    useEffect(() => () => {
        unmounted.current = true;
        if (live.current) {
            cancelCode();
        }
    }, []);

    const counting = phase.name === 'code';
    useEffect(() => {
        if (!counting) {
            return undefined;
        }
        const id = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(id);
    }, [counting]);

    useEffect(() => {
        if (!copied) {
            return undefined;
        }
        const id = window.setTimeout(() => setCopied(false), 2000);
        return () => window.clearTimeout(id);
    }, [copied]);

    // Shows the code that is pending now, which a start elsewhere may have replaced; none pending leaves the end to its own report.
    const resyncs = useSelector(selectDeviceConnectResyncs);
    useEffect(() => {
        if (phase.name !== 'code' || resyncs <= phase.resyncs) {
            return undefined;
        }
        let superseded = false;
        const recheck = (current: DeviceCode | null) => {
            if (!superseded) {
                setNow(Date.now());
                setPhase((p) => (p.name === 'code' ? {...p, code: current && current.user_code !== p.code.user_code ? current : p.code, resyncs} : p));
            }
        };
        getDeviceConnect().then(recheck, (err: unknown) => {
            // eslint-disable-next-line no-console
            console.warn('[opentalk] checking the pending device code failed:', err);
            recheck(null);
        });
        return () => {
            superseded = true;
        };
    }, [phase, resyncs]);

    const ended = useSelector(selectDeviceConnectEnded);
    const changes = useSelector(selectOAuthChanges);
    const connection = useSelector(selectOAuthConnection);
    const email = useSelector(selectOAuthEmail);

    // A browser sign-in in another tab connects the user just as well as this code.
    const connected = phase.name === 'code' && changes > phase.changes && connection === 'connected';
    let endMessage: string | null = null;
    if (phase.name === 'failed') {
        endMessage = phase.message;
    } else if (phase.name === 'code' && ended && ended.seq > phase.endedSeq) {
        endMessage = t(ENDED[ended.status]);
    } else if (phase.name === 'code' && Date.parse(phase.code.expires_at) <= now) {
        endMessage = t(ENDED.expired);
    }

    const finish = useRef(() => {});
    useLayoutEffect(() => {
        finish.current = () => {
            const message = email ? t({de: `Mit OpenTalk verbunden als ${email}`, en: `Connected to OpenTalk as ${email}`}) : t({de: 'Mit OpenTalk verbunden', en: 'Connected to OpenTalk'});
            dispatch(noticeSet({kind: 'info', message}));
            onClose();
        };
    });
    useEffect(() => {
        if (connected) {
            finish.current();
        }
    }, [connected]);

    const view = endMessage === null ? phase.name : 'end';
    const panelRef = useRef<HTMLDivElement>(null);
    const newCodeRef = useRef<HTMLButtonElement>(null);
    const lastView = useRef(view);

    // A phase change replaces the focused control; keep focus on the new step instead of dropping it to the body.
    useLayoutEffect(() => {
        if (lastView.current === view) {
            return;
        }
        lastView.current = view;
        const panel = panelRef.current;
        if (!panel) {
            return;
        }
        const active = document.activeElement;
        const dialog = panel.closest('[role="dialog"]');
        if (active === null || active === document.body || active === panel || active === dialog) {
            const target = view === 'end' ? newCodeRef.current ?? panel : panel;
            target.focus();
        }
    }, [view]);

    const requestCode = () => {
        setPhase({name: 'starting'});
        setAttempt((a) => a + 1);
    };

    const signInHere = () => {
        openBrowserSignIn(dispatch);
        onClose();
    };

    const cancelButton = (
        <button
            type='button'
            className='btn btn-tertiary'
            onClick={onClose}
        >
            {t({de: 'Abbrechen', en: 'Cancel'})}
        </button>
    );

    if (phase.name === 'choose') {
        return (
            <div
                ref={panelRef}
                tabIndex={-1}
                className='ot-device-connect ot-surface'
            >
                <p className='ot-device-connect__text ot-device-connect__secondary'>
                    {t({
                        de: 'Melde dich in einem neuen Tab bei OpenTalk an, oder bestätige einen Code auf einem anderen Gerät, zum Beispiel deinem Handy.',
                        en: 'Sign in to OpenTalk in a new tab, or confirm a code on another device, such as your phone.',
                    })}
                </p>
                <div className='ot-device-connect__stack'>
                    <button
                        type='button'
                        className='btn btn-primary'
                        onClick={signInHere}
                    >
                        {t({de: 'Im Browser anmelden', en: 'Sign in with browser'})}
                    </button>
                    <button
                        type='button'
                        className='btn btn-tertiary'
                        data-testid='opentalk-device-connect-use-code'
                        onClick={requestCode}
                    >
                        {t({de: 'Mit Code anmelden', en: 'Sign in with code'})}
                    </button>
                </div>
                <div className='ot-device-connect__actions'>{cancelButton}</div>
            </div>
        );
    }

    if (phase.name === 'starting') {
        return (
            <div
                ref={panelRef}
                tabIndex={-1}
                className='ot-device-connect ot-surface'
            >
                <p
                    role='status'
                    className='ot-device-connect__text ot-device-connect__secondary'
                >
                    {t({de: 'Code wird angefordert…', en: 'Requesting a code…'})}
                </p>
                <div className='ot-device-connect__actions'>{cancelButton}</div>
            </div>
        );
    }

    if (endMessage !== null) {
        return (
            <div
                ref={panelRef}
                tabIndex={-1}
                className='ot-device-connect ot-surface'
            >
                <p
                    role='alert'
                    className='ot-device-connect__text'
                >
                    {endMessage}
                </p>
                <div className='ot-device-connect__actions'>
                    <button
                        type='button'
                        className='btn btn-tertiary'
                        onClick={onClose}
                    >
                        {t({de: 'Schließen', en: 'Close'})}
                    </button>
                    <button
                        ref={newCodeRef}
                        type='button'
                        className='btn btn-primary'
                        onClick={requestCode}
                    >
                        {t({de: 'Neuen Code anfordern', en: 'Get a new code'})}
                    </button>
                </div>
            </div>
        );
    }

    if (phase.name !== 'code') {
        return null;
    }
    const {code} = phase;
    const remaining = formatRemaining(Date.parse(code.expires_at) - now);

    // Shortened for typing on a phone; browsers assume https for an address without a scheme.
    const typedAddress = code.verification_uri.replace(/^https:\/\//, '');
    const openSignInPage = () => {
        // On Desktop an external URL opens in the system browser.
        window.open(code.verification_uri_complete ?? code.verification_uri, '_blank', 'noopener,noreferrer');
    };
    const copyCode = () => {
        // Without a secure context there is no clipboard; the code stays selectable for a manual copy.
        navigator.clipboard?.writeText(code.user_code).then(() => setCopied(true), () => {});
    };

    return (
        <div
            ref={panelRef}
            tabIndex={-1}
            className='ot-device-connect ot-surface'
        >
            <p className='ot-device-connect__text'>
                {t({de: 'Öffne die Anmeldeseite, melde dich bei OpenTalk an und bestätige diesen Code:', en: 'Open the sign-in page, sign in to OpenTalk and confirm this code:'})}
            </p>
            <div className='ot-device-connect__code-row'>
                <span
                    data-testid='opentalk-device-code'
                    className='ot-device-connect__code'
                >
                    {code.user_code}
                </span>
                <button
                    type='button'
                    className='btn btn-tertiary btn-sm'
                    onClick={copyCode}
                >
                    {copied ? t({de: 'Kopiert', en: 'Copied'}) : t({de: 'Code kopieren', en: 'Copy code'})}
                </button>
            </div>
            <p className='ot-device-connect__text ot-device-connect__secondary'>
                {t({de: 'Auf einem anderen Gerät, zum Beispiel deinem Handy, öffnest du ', en: 'On another device, such as your phone, open '})}
                <strong style={{userSelect: 'all', overflowWrap: 'anywhere'}}>{typedAddress}</strong>
                {t({de: ' und gibst den Code dort ein.', en: ' and enter the code there.'})}
            </p>
            <p className='ot-device-connect__text ot-device-connect__secondary'>
                <span role='status'>{t({de: 'Warte auf deine Bestätigung.', en: 'Waiting for your confirmation.'})}</span>
                {' '}
                {t({de: `Der Code läuft in ${remaining} ab.`, en: `The code expires in ${remaining}.`})}
            </p>
            {offerBrowser && (
                <button
                    type='button'
                    className='btn btn-quaternary btn-sm ot-device-connect__browser-link'
                    onClick={signInHere}
                >
                    {t({de: 'Browser-Anmeldung nutzen', en: 'Use browser sign-in'})}
                </button>
            )}
            <div className='ot-device-connect__actions'>
                {cancelButton}
                <button
                    type='button'
                    className='btn btn-primary'
                    onClick={openSignInPage}
                >
                    {t({de: 'Anmeldeseite öffnen', en: 'Open sign-in page'})}
                </button>
            </div>
        </div>
    );
};
