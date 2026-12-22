import type React from 'react';
import {useRef} from 'react';
import {useSelector} from 'react-redux';

import {useAttachTrack} from '../../hooks/use_attach_track';
import {selectLocalParticipantId, selectCamEnabled, selectTracksPerParticipant} from '../../util/selectors';
import type {ControlsTone} from '../controls_bar/component';

const SelfPreviewInner: React.FC<{trackId: string}> = ({trackId}) => {
    const elRef = useRef<HTMLVideoElement | null>(null);
    useAttachTrack(trackId, elRef, 'self-preview');

    return (
        <video
            ref={elRef}
            autoPlay={true}
            playsInline={true}
            muted={true}
            className='ot-self-preview__video'
        />
    );
};

export interface SelfPreviewProps {
    tone?: ControlsTone;
}

export const SelfPreview: React.FC<SelfPreviewProps> = ({tone = 'widget'}) => {
    const localId = useSelector(selectLocalParticipantId);
    const camEnabled = useSelector(selectCamEnabled);
    const perParticipant = useSelector(selectTracksPerParticipant);
    const trackId: string | undefined = localId ? perParticipant[localId]?.videoTrackId : undefined;

    if (!camEnabled || !trackId) {
        return null;
    }

    return (
        <div
            data-testid='self-preview'
            className={`ot-self-preview ot-self-preview--${tone}`}
        >
            <SelfPreviewInner trackId={trackId}/>
        </div>
    );
};
