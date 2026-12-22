import type React from 'react';
import {useRef, useState} from 'react';
import {useDispatch, useSelector} from 'react-redux';

import './component.css';

import type {GlobalState} from '@mattermost/types/store';

import * as trackRegistry from '../../conference/livekit/track_registry';
import {useAttachTrack} from '../../hooks/use_attach_track';
import {setPinnedParticipant} from '../../store/slice_session';
import {useT} from '../../util/i18n';
import {initialsOf} from '../../util/initials';
import {selectIsSpeaking, selectParticipantsById, selectPinnedParticipantId, selectTracksPerParticipant} from '../../util/selectors';
import {ParticipantMenu} from '../participant_menu/component';
import {Icon} from '../ui/icon';
import {PinOffIcon} from '../ui/local_icon';
import {Tooltip} from '../ui/tooltip';

const VideoTileInner: React.FC<{trackId: string; participantId: string; contain: boolean}> = ({trackId, participantId, contain}) => {
    const elRef = useRef<HTMLVideoElement | null>(null);
    useAttachTrack(trackId, elRef, 'participant tile video');

    return (
        <video
            ref={elRef}
            autoPlay={true}
            playsInline={true}
            muted={true}
            data-testid={`participant-tile-video-${participantId}`}
            className={contain ? 'ot-stage-tile__video ot-stage-tile__video--contain' : 'ot-stage-tile__video'}
            style={{width: '100%', height: '100%', objectFit: contain ? 'contain' : 'cover'}}
        />
    );
};

export interface ParticipantTileProps {
    participantId: string;

    /** Override the tile's video-track id (e.g. force screen-track in screen-focus layout).
        Defaults to videoTrackId from the tracks slice for this participant. */
    overrideTrackId?: string;
    width: number | string;
    height: number | string;
}

export const ParticipantTile: React.FC<ParticipantTileProps> = ({participantId, overrideTrackId, width, height}) => {
    const byId = useSelector(selectParticipantsById);
    const participant = byId[participantId];
    const perParticipant = useSelector(selectTracksPerParticipant);

    const sliceTrackId: string | undefined = perParticipant[participantId]?.videoTrackId;
    const trackId = overrideTrackId ?? sliceTrackId;

    // A muted camera keeps its subscribed track (LiveKit's default camera-off), which renders black.
    // The override is a screen share, which the camera state does not affect.
    const cameraOff = overrideTrackId === undefined && participant?.cameraOff === true;
    const hasRegistryTrack = trackId != null && trackRegistry.get(trackId) != null;
    const showVideo = trackId != null && hasRegistryTrack && !cameraOff;

    const displayName: string = participant?.displayName ?? '';
    const name = displayName || participantId.slice(0, 8);
    const isSpeaking = useSelector((state: GlobalState) => selectIsSpeaking(state, participantId));
    const isMuted = participant?.muted === true;
    const handRaised = participant?.handRaised === true;
    const isModerator = participant?.role === 'moderator' || participant?.isHost === true;

    const [hovered, setHovered] = useState(false);
    const showLabel = hovered || isMuted;

    const t = useT();
    const dispatch = useDispatch();
    const pinnedId = useSelector(selectPinnedParticipantId);
    const isPinned = pinnedId === participantId;

    const statusWords: string[] = [];
    if (isMuted) {
        statusWords.push(t({de: 'stummgeschaltet', en: 'muted'}));
    }
    if (handRaised) {
        statusWords.push(t({de: 'Hand gehoben', en: 'hand raised'}));
    }
    if (isModerator) {
        statusWords.push(t({de: 'Moderator', en: 'moderator'}));
    }
    if (isSpeaking) {
        statusWords.push(t({de: 'spricht', en: 'speaking'}));
    }
    const ariaLabel = statusWords.length > 0 ? `${name}: ${statusWords.join(', ')}` : name;

    const pinLabel = isPinned ? t({de: 'Anheftung lösen', en: 'Unpin'}) : t({de: 'Für mich anheften', en: 'Pin for me'});

    return (
        <div
            data-testid={`participant-tile-${participantId}`}
            data-speaking={isSpeaking ? 'true' : undefined}
            role='group'
            aria-label={ariaLabel}
            className={isSpeaking ? 'ot-stage-tile ot-stage-tile--speaking' : 'ot-stage-tile'}
            style={{width, height}}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
        >
            {showVideo ? (
                <VideoTileInner
                    trackId={trackId}
                    participantId={participantId}
                    contain={overrideTrackId !== undefined}
                />
            ) : (
                <span
                    className='ot-stage-tile__initials'
                    aria-hidden='true'
                >
                    {initialsOf(name)}
                </span>
            )}
            {(isMuted || handRaised || isModerator) && (
                <div
                    className='ot-stage-tile__badges'
                    aria-hidden='true'
                >
                    {isMuted && (
                        <span
                            data-testid={`participant-tile-muted-${participantId}`}
                            className='ot-stage-tile__badge ot-stage-tile__badge--muted'
                            aria-hidden='true'
                        >
                            <Icon
                                name='microphone-off'
                                size={16}
                            />
                        </span>
                    )}
                    {handRaised && (
                        <span
                            data-testid={`participant-tile-hand-${participantId}`}
                            className='ot-stage-tile__badge ot-stage-tile__badge--hand'
                            aria-hidden='true'
                        >
                            <Icon
                                name='hand-right'
                                size={16}
                            />
                        </span>
                    )}
                    {isModerator && (
                        <span
                            data-testid={`participant-tile-moderator-${participantId}`}
                            className='ot-stage-tile__badge ot-stage-tile__badge--moderator'
                            aria-hidden='true'
                        >
                            <Icon
                                name='crown-outline'
                                size={16}
                            />
                        </span>
                    )}
                </div>
            )}
            <ParticipantMenu participantId={participantId}/>
            <Tooltip title={pinLabel}>
                <button
                    type='button'
                    data-testid={`participant-tile-pin-${participantId}`}
                    onClick={() => dispatch(setPinnedParticipant(isPinned ? null : participantId))}
                    aria-label={`${pinLabel}: ${name}`}
                    aria-pressed={isPinned}
                    className={isPinned ? 'ot-stage-tile__control ot-stage-tile__control--pin ot-stage-tile__control--active' : 'ot-stage-tile__control ot-stage-tile__control--pin'}
                >
                    {isPinned ? (
                        <PinOffIcon size={12}/>
                    ) : (
                        <Icon
                            name='pin'
                            size={12}
                        />
                    )}
                </button>
            </Tooltip>
            <span
                data-testid={`participant-tile-label-${participantId}`}
                className={showLabel ? 'ot-stage-tile__label' : 'ot-sr-only'}
            >
                {name}
            </span>
        </div>
    );
};
