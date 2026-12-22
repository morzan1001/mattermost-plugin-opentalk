import type React from 'react';
import {useId, useRef} from 'react';
import {useSelector} from 'react-redux';

import './component.css';

import {agreeToConsent, declineConsent} from '../../conference/controller';
import {capturesVideo, type ConsentFeature} from '../../conference/signaling/modules/consent';
import {useT, type Translatable} from '../../util/i18n';
import {selectConsent, selectSessionStatus} from '../../util/selectors';
import {Dialog} from '../ui/dialog';

const FEATURE_LABELS: Record<string, Translatable> = {
    recording: {de: 'Aufzeichnung', en: 'Recording'},
    streaming: {de: 'Livestream', en: 'Live stream'},
    live_subtitles: {de: 'Live-Untertitel', en: 'Live subtitles'},
};

function featureLabel(f: ConsentFeature): Translatable {
    if (f.feature === 'automatic_meeting_protocol') {
        return f.pseudonymous ? {de: 'Automatisches Protokoll (pseudonymisiert)', en: 'Automatic call minutes (pseudonymized)'} : {de: 'Automatisches Protokoll (mit Namen)', en: 'Automatic call minutes (with names)'};
    }

    // A newer controller may add features; its wire name beats an empty line.
    return FEATURE_LABELS[f.feature] ?? {de: f.feature, en: f.feature};
}

// Root component for controller 3.0's consent module; 0.35 rooms never open it.
const ConsentPrompt: React.FC = () => {
    const t = useT();
    const status = useSelector(selectSessionStatus);
    const consent = useSelector(selectConsent);
    const declineRef = useRef<HTMLButtonElement>(null);
    const bodyId = useId();

    // Escape declines as well: the call continues without the features that need consent.
    return (
        <Dialog
            open={status === 'connected' && consent.promptOpen}
            onClose={() => declineConsent()}
            title={t({de: 'Deine Zustimmung wird benötigt', en: 'Your consent is needed'})}
            describedBy={bodyId}
            width={480}
            initialFocusRef={declineRef}
            showCloseButton={false}
            closeOnBackdropClick={false}
            testId='consent-prompt'
            footer={(
                <>
                    <button
                        ref={declineRef}
                        type='button'
                        className='btn btn-tertiary'
                        data-testid='consent-decline'
                        onClick={() => declineConsent()}
                    >
                        {t({de: 'Ablehnen', en: 'Decline'})}
                    </button>
                    <button
                        type='button'
                        className='btn btn-primary'
                        data-testid='consent-agree'
                        onClick={() => agreeToConsent()}
                    >
                        {t({de: 'Zustimmen', en: 'Agree'})}
                    </button>
                </>
            )}
        >
            <div id={bodyId}>
                <p className='ot-consent__lead'>
                    {t({de: 'In diesem Anruf läuft:', en: 'Active in this call:'})}
                </p>
                <ul className='ot-consent__features'>
                    {consent.shown.map((f) => (
                        <li key={f.feature === 'automatic_meeting_protocol' ? `${f.feature}:${f.pseudonymous}` : f.feature}>
                            {t(featureLabel(f))}
                        </li>
                    ))}
                </ul>
                <p className='ot-consent__consequence'>
                    {capturesVideo(consent.shown) ? t({
                        de: 'Ohne Zustimmung bleiben dein Mikrofon, deine Kamera und deine Bildschirmfreigabe aus.',
                        en: 'Without your consent, your microphone, camera and screen share stay off.',
                    }) : t({
                        de: 'Ohne Zustimmung bleibt dein Mikrofon aus.',
                        en: 'Without your consent, your microphone stays off.',
                    })}
                </p>
            </div>
        </Dialog>
    );
};

export default ConsentPrompt;
