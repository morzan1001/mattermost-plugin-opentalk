import type React from 'react';
import ReactDOM from 'react-dom';
import {useSelector} from 'react-redux';

import {agreeToConsent, declineConsent} from '../../conference/controller';
import {capturesVideo, type ConsentFeature} from '../../conference/signaling/modules/consent';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {useT, type Translatable} from '../../util/i18n';
import {selectConsent, selectSessionStatus} from '../../util/selectors';

const FEATURE_LABELS: Record<string, Translatable> = {
    recording: {de: 'Aufzeichnung', en: 'Recording'},
    streaming: {de: 'Livestream', en: 'Live stream'},
    live_subtitles: {de: 'Live-Untertitel', en: 'Live subtitles'},
};

function featureLabel(f: ConsentFeature): Translatable {
    if (f.feature === 'automatic_meeting_protocol') {
        return f.pseudonymous ? {de: 'Automatisches Protokoll (pseudonymisiert)', en: 'Automatic meeting minutes (pseudonymized)'} : {de: 'Automatisches Protokoll (mit Namen)', en: 'Automatic meeting minutes (with names)'};
    }

    // A newer controller may add features; its wire name beats an empty line.
    return FEATURE_LABELS[f.feature] ?? {de: f.feature, en: f.feature};
}

const buttonStyle: React.CSSProperties = {
    padding: '8px 14px',
    borderRadius: 6,
    border: '1px solid rgba(255,255,255,0.15)',
    background: 'transparent',
    color: 'white',
    cursor: 'pointer',
    fontSize: 13,
};

const ConsentDialog: React.FC<{features: ConsentFeature[]}> = ({features}) => {
    const t = useT();
    const root = useOverlayRoot();

    return ReactDOM.createPortal(
        <div
            className='ot-z-dialog'
            style={{
                position: 'fixed',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(0,0,0,0.45)',
            }}
        >
            <div
                data-testid='consent-prompt'
                role='dialog'
                aria-modal='true'
                aria-labelledby='opentalk-consent-title'
                style={{
                    background: '#22293a',
                    color: 'white',
                    padding: 20,
                    borderRadius: 10,
                    boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
                    maxWidth: 420,
                    fontFamily: 'Inter, system-ui, sans-serif',
                    fontSize: 13,
                }}
            >
                <div
                    id='opentalk-consent-title'
                    style={{fontSize: 15, fontWeight: 600, marginBottom: 8}}
                >
                    {t({de: 'Deine Zustimmung wird benötigt', en: 'Your consent is needed'})}
                </div>
                <div style={{color: 'rgba(255,255,255,0.75)'}}>
                    {t({de: 'In diesem Meeting läuft:', en: 'This meeting is running:'})}
                </div>
                <ul style={{margin: '6px 0 10px', paddingLeft: 20}}>
                    {features.map((f) => (
                        <li key={f.feature === 'automatic_meeting_protocol' ? `${f.feature}:${f.pseudonymous}` : f.feature}>{t(featureLabel(f))}</li>
                    ))}
                </ul>
                <div style={{color: 'rgba(255,255,255,0.75)', marginBottom: 16}}>
                    {capturesVideo(features) ? t({
                        de: 'Ohne Zustimmung bleiben dein Mikrofon, deine Kamera und deine Bildschirmfreigabe aus.',
                        en: 'Without your consent, your microphone, camera and screen share stay off.',
                    }) : t({
                        de: 'Ohne Zustimmung bleibt dein Mikrofon aus.',
                        en: 'Without your consent, your microphone stays off.',
                    })}
                </div>
                <div style={{display: 'flex', justifyContent: 'flex-end', gap: 8}}>
                    <button
                        type='button'
                        data-testid='consent-decline'
                        style={buttonStyle}
                        onClick={() => declineConsent()}
                    >
                        {t({de: 'Ablehnen', en: 'Decline'})}
                    </button>
                    <button
                        type='button'
                        data-testid='consent-agree'
                        style={{...buttonStyle, border: 'none', background: '#00B59C', fontWeight: 600}}
                        onClick={() => agreeToConsent()}
                    >
                        {t({de: 'Zustimmen', en: 'Agree'})}
                    </button>
                </div>
            </div>
        </div>,
        root,
    );
};

// Root component for controller 3.0's consent module; 0.35 rooms never open it.
const ConsentPrompt: React.FC = () => {
    const status = useSelector(selectSessionStatus);
    const consent = useSelector(selectConsent);

    if (status !== 'connected' || !consent.promptOpen) {
        return null;
    }
    return <ConsentDialog features={consent.shown}/>;
};

export default ConsentPrompt;
