import type React from 'react';
import {useSelector} from 'react-redux';

import './component.css';

import {GridLayout} from './grid_layout';
import {ParticipantTile} from './participant_tile';

import {useIsNarrowViewport} from '../../hooks/use_panel_open';
import {selectParticipantOrder, selectScreenSharerId, selectTracksPerParticipant} from '../../util/selectors';

export const ScreenFocusLayout: React.FC = () => {
    const order = useSelector(selectParticipantOrder);
    const perParticipant = useSelector(selectTracksPerParticipant);
    const screenSharerId = useSelector(selectScreenSharerId);
    const narrow = useIsNarrowViewport();

    const screenTrackId = screenSharerId === undefined ? undefined : perParticipant[screenSharerId].screenTrackId;
    if (screenSharerId === undefined || screenTrackId === undefined) {
        return <GridLayout/>;
    }

    return (
        <div
            data-testid='screen-focus-layout'
            className={narrow ? 'ot-screen-focus-layout ot-screen-focus-layout--narrow' : 'ot-screen-focus-layout'}
        >
            <div className='ot-screen-focus-layout__main'>
                <ParticipantTile
                    participantId={screenSharerId}
                    overrideTrackId={screenTrackId}
                    width='100%'
                    height='100%'
                />
            </div>
            <div
                data-testid='screen-focus-filmstrip'
                className={narrow ? 'ot-screen-focus-layout__filmstrip ot-screen-focus-layout__filmstrip--narrow' : 'ot-screen-focus-layout__filmstrip'}
            >
                {order.filter((id: string) => id !== screenSharerId).map((id: string) => (
                    <ParticipantTile
                        key={id}
                        participantId={id}
                        width={narrow ? 160 : '100%'}
                        height={narrow ? 90 : 120}
                    />
                ))}
            </div>
        </div>
    );
};
