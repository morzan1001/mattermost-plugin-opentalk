import type React from 'react';
import {useMemo, useRef} from 'react';
import {useDispatch, useSelector} from 'react-redux';

import {useAttachTrack} from '../../hooks/use_attach_track';
import {setAudioBlocked} from '../../store/slice_session';
import {selectSessionStatus, selectTracksPerParticipant} from '../../util/selectors';

interface RemoteAudio {
    participantId: string;
    trackId: string;
}

const AudioElement: React.FC<{trackId: string}> = ({trackId}) => {
    const dispatch = useDispatch();
    const elRef = useRef<HTMLAudioElement | null>(null);

    // Autoplay may be blocked until the user interacts with the page; surface
    // a recovery prompt instead of silently having no remote audio.
    // (Promise.resolve guards environments where play() returns undefined.)
    useAttachTrack(trackId, elRef, 'audio', (el) => {
        Promise.resolve(el.play()).catch(() => dispatch(setAudioBlocked(true)));
    });

    return (
        <audio
            ref={elRef}
            autoPlay={true}
        />
    );
};

const AudioRenderer: React.FC = () => {
    const tracksByParticipant = useSelector(selectTracksPerParticipant);
    const sessionStatus = useSelector(selectSessionStatus);

    const audioTracks = useMemo<RemoteAudio[]>(() => {
        const list: RemoteAudio[] = [];
        for (const [participantId, tr] of Object.entries(tracksByParticipant)) {
            for (const trackId of [tr.audioTrackId, tr.screenAudioTrackId]) {
                if (trackId) {
                    list.push({participantId, trackId});
                }
            }
        }
        return list;
    }, [tracksByParticipant]);

    if (sessionStatus !== 'connected') {
        return null;
    }

    return (
        <div
            className='opentalk-audio-renderer'
            style={{display: 'none'}}
        >
            {audioTracks.map((a) => (
                <AudioElement
                    key={a.trackId}
                    trackId={a.trackId}
                />
            ))}
        </div>
    );
};

export default AudioRenderer;
