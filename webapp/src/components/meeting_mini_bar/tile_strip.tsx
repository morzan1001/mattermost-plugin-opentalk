import type React from 'react';
import {useCallback, useRef, useState} from 'react';
import {useSelector} from 'react-redux';

import type {GlobalState} from '@mattermost/types/store';

import * as trackRegistry from '../../conference/livekit/track_registry';
import {useAttachTrack} from '../../hooks/use_attach_track';
import {WIDGET_DEFAULT_WIDTH} from '../../hooks/use_draggable';
import type {ParticipantInfo} from '../../store/slice_participants';
import {useT} from '../../util/i18n';
import {initialsOf} from '../../util/initials';
import {selectIsSpeaking, selectParticipantOrder, selectParticipantsById, selectTracksPerParticipant, selectLocalParticipantId} from '../../util/selectors';
import type {ControlsTone} from '../controls_bar/component';

export const TILE_WIDTH = 128;
export const TILE_GAP = 4;
export const OVERFLOW_TILE_WIDTH = 56;
const MAX_VISIBLE_TILES = 4;
const WIDGET_ROW_PADDING = 12;
export const DEFAULT_STRIP_WIDTH = WIDGET_DEFAULT_WIDTH - (2 * WIDGET_ROW_PADDING);

export interface TileStripLayout {
    visibleTiles: number;
    overflowCount: number;
}

// Fits as many full tiles as the strip leaves room for; an overflow tile takes the last slot.
export function tileStripLayout(availableWidth: number, total: number): TileStripLayout {
    if (total <= 0) {
        return {visibleTiles: 0, overflowCount: 0};
    }
    const avail = Math.max(0, Math.floor(availableWidth));
    const fit = Math.min(MAX_VISIBLE_TILES, Math.max(0, Math.floor((avail + TILE_GAP) / (TILE_WIDTH + TILE_GAP))));
    if (total <= fit) {
        return {visibleTiles: total, overflowCount: 0};
    }
    const withBadge = Math.min(MAX_VISIBLE_TILES - 1, Math.max(0, Math.floor((avail - OVERFLOW_TILE_WIDTH) / (TILE_WIDTH + TILE_GAP))));
    return {visibleTiles: withBadge, overflowCount: total - withBadge};
}

const VideoTile: React.FC<{trackId: string; participantId: string}> = ({trackId, participantId}) => {
    const elRef = useRef<HTMLVideoElement | null>(null);
    useAttachTrack(trackId, elRef, 'tile video');

    return (
        <video
            ref={elRef}
            autoPlay={true}
            playsInline={true}
            muted={true}
            data-testid={`tile-video-${participantId}`}
            className='ot-tile__video'
        />
    );
};

const Tile: React.FC<{participant: ParticipantInfo; videoTrackId?: string}> = ({participant, videoTrackId}) => {
    const isSpeaking = useSelector((state: GlobalState) => selectIsSpeaking(state, participant.id));
    const t = useT();

    // A muted camera keeps its subscribed track (LiveKit's default camera-off), which renders black.
    const hasRegistryTrack = videoTrackId != null && trackRegistry.get(videoTrackId) != null;
    const showVideo = videoTrackId != null && hasRegistryTrack && participant.cameraOff !== true;
    const name = participant.displayName || participant.id.slice(0, 8);
    const label = isSpeaking ? `${name} ${t({de: 'spricht', en: 'speaking'})}` : name;

    return (
        <div
            role='group'
            aria-label={label}
            data-testid={`tile-${participant.id}`}
            data-speaking={isSpeaking ? 'true' : undefined}
            className='ot-tile'
        >
            {showVideo ? (
                <VideoTile
                    trackId={videoTrackId}
                    participantId={participant.id}
                />
            ) : (
                <span
                    className='ot-tile__initials'
                    aria-hidden='true'
                >
                    {initialsOf(participant.displayName)}
                </span>
            )}
            <span className='ot-tile__name'>{name}</span>
        </div>
    );
};

export interface TileStripProps {
    tone?: ControlsTone;
}

export const TileStrip: React.FC<TileStripProps> = ({tone = 'widget'}) => {
    const allOrder = useSelector(selectParticipantOrder);
    const byId = useSelector(selectParticipantsById);
    const perParticipant = useSelector(selectTracksPerParticipant);
    const localId = useSelector(selectLocalParticipantId);
    const [measuredWidth, setMeasuredWidth] = useState(0);

    const stripRef = useCallback((node: HTMLDivElement | null) => {
        if (!node) {
            return undefined;
        }
        const measure = () => {
            if (node.clientWidth > 0) {
                setMeasuredWidth(node.clientWidth);
            }
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    const order: string[] = localId ? allOrder.filter((id: string) => id !== localId) : allOrder;
    const total = order.length;

    if (total === 0) {
        return null;
    }

    const available = measuredWidth > 0 ? measuredWidth : DEFAULT_STRIP_WIDTH;
    const {visibleTiles, overflowCount} = tileStripLayout(available, total);
    const visibleIds = order.slice(0, visibleTiles);

    return (
        <div
            ref={stripRef}
            className={`opentalk-tile-strip ot-tile-strip--${tone}`}
        >
            {visibleIds.map((id) => {
                const participant: ParticipantInfo = byId[id];
                if (!participant) {
                    return null;
                }
                const videoTrackId: string | undefined = perParticipant[id]?.videoTrackId;
                return (
                    <Tile
                        key={id}
                        participant={participant}
                        videoTrackId={videoTrackId}
                    />
                );
            })}
            {overflowCount > 0 && (
                <div
                    data-testid='tile-strip-overflow'
                    className='ot-tile ot-tile--overflow'
                >
                    {`+${overflowCount}`}
                </div>
            )}
        </div>
    );
};
