import {render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import {DEFAULT_STRIP_WIDTH, OVERFLOW_TILE_WIDTH, TILE_WIDTH, TileStrip, tileStripLayout} from './tile_strip';

import * as trackRegistry from '../../conference/livekit/track_registry';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

const stateKey = PLUGIN_STATE_KEY;

const mockAttach = jest.fn();
const mockDetach = jest.fn();

jest.mock('../../conference/livekit/track_registry', () => {
    const {makeTrackRegistryMock} = require('../../test/track_registry_mock');
    return makeTrackRegistryMock((id: string) => ({attach: mockAttach, detach: mockDetach, sid: id}));
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore(participants: any, tracks: any = {}, locale?: string) {
    return createStore(() => ({
        entities: locale ? {users: {currentUserId: 'me', profiles: {me: {locale}}}} : {},
        [stateKey]: {
            participants,
            tracks: {perParticipant: {}, ...tracks},
        },
    }));
}

function makeParticipants(ids: string[]) {
    const byId: Record<string, {id: string; displayName: string}> = {};
    for (const id of ids) {
        byId[id] = {id, displayName: `User ${id}`};
    }
    return {byId, order: ids};
}

function renderStrip(store: ReturnType<typeof makeStore>, props: {tone?: 'widget' | 'expanded'} = {}) {
    return render(
        <Provider store={store}>
            <TileStrip {...props}/>
        </Provider>,
    );
}

// Width a rendered strip needs: tiles, the gaps between all children, and the overflow tile when present.
function renderedWidth(tiles: number, overflow: boolean): number {
    const children = tiles + (overflow ? 1 : 0);
    if (children === 0) {
        return 0;
    }
    return (tiles * TILE_WIDTH) + (overflow ? OVERFLOW_TILE_WIDTH : 0) + ((children - 1) * 4);
}

beforeEach(() => {
    mockAttach.mockReset();
    mockDetach.mockReset();
    (trackRegistry.get as jest.Mock).mockImplementation((id: string) => ({
        attach: mockAttach,
        detach: mockDetach,
        sid: id,
    }));
});

describe('tileStripLayout', () => {
    it('fits two tiles at the default widget width', () => {
        expect(tileStripLayout(DEFAULT_STRIP_WIDTH, 1)).toEqual({visibleTiles: 1, overflowCount: 0});
        expect(tileStripLayout(DEFAULT_STRIP_WIDTH, 2)).toEqual({visibleTiles: 2, overflowCount: 0});
        expect(tileStripLayout(DEFAULT_STRIP_WIDTH, 4)).toEqual({visibleTiles: 2, overflowCount: 2});
        expect(tileStripLayout(DEFAULT_STRIP_WIDTH, 5)).toEqual({visibleTiles: 2, overflowCount: 3});
        expect(tileStripLayout(DEFAULT_STRIP_WIDTH, 9)).toEqual({visibleTiles: 2, overflowCount: 7});
    });

    it('shows four tiles without overflow when the widget is wide enough', () => {
        expect(tileStripLayout(600, 4)).toEqual({visibleTiles: 4, overflowCount: 0});
        expect(tileStripLayout(600, 5)).toEqual({visibleTiles: 3, overflowCount: 2});
        expect(tileStripLayout(600, 7)).toEqual({visibleTiles: 3, overflowCount: 4});
    });

    it('never allocates more width than the strip has', () => {
        for (const available of [240, 300, DEFAULT_STRIP_WIDTH, 400, 500, 600, 800]) {
            for (const total of [1, 2, 3, 4, 5, 7, 9]) {
                const {visibleTiles, overflowCount} = tileStripLayout(available, total);
                expect(visibleTiles + overflowCount).toBe(total);
                expect(overflowCount > 0 || visibleTiles <= 4).toBe(true);
                if (total > 0 && overflowCount > 0 && visibleTiles === 0) {
                    // The overflow marker still has to fit on its own.
                    expect(OVERFLOW_TILE_WIDTH).toBeLessThanOrEqual(available);
                } else if (total > 0) {
                    expect(renderedWidth(visibleTiles, overflowCount > 0)).toBeLessThanOrEqual(available);
                }
            }
        }
    });
});

describe('TileStrip', () => {
    it('renders nothing when the participants slice is empty', () => {
        const store = makeStore({byId: {}, order: []});
        const {container} = renderStrip(store);
        expect(container).toBeEmptyDOMElement();
    });

    it('renders 2 initials tiles and no overflow badge for 2 participants', () => {
        const store = makeStore(makeParticipants(['p1', 'p2']));
        renderStrip(store);
        expect(screen.getByTestId('tile-p1')).toBeInTheDocument();
        expect(screen.getByTestId('tile-p2')).toBeInTheDocument();
        expect(screen.queryByTestId('tile-strip-overflow')).not.toBeInTheDocument();

        // "User p1" -> first letters of "User" and "p1" -> UP (no video tracks in store)
        expect(screen.getAllByText('UP').length).toBeGreaterThanOrEqual(1);
    });

    it('fits 4 remote participants at the default width without clipping any tile', () => {
        const store = makeStore(makeParticipants(['p1', 'p2', 'p3', 'p4']));
        renderStrip(store);
        expect(screen.getByTestId('tile-p1')).toBeInTheDocument();
        expect(screen.getByTestId('tile-p2')).toBeInTheDocument();
        expect(screen.queryByTestId('tile-p3')).not.toBeInTheDocument();
        expect(screen.queryByTestId('tile-p4')).not.toBeInTheDocument();
        const badge = screen.getByTestId('tile-strip-overflow');
        expect(badge.textContent).toBe('+2');
        expect(renderedWidth(2, true)).toBeLessThanOrEqual(DEFAULT_STRIP_WIDTH);
    });

    it('fits 5 remote participants at the default width with a fully visible overflow tile', () => {
        const store = makeStore(makeParticipants(['p1', 'p2', 'p3', 'p4', 'p5']));
        renderStrip(store);
        expect(screen.getByTestId('tile-p1')).toBeInTheDocument();
        expect(screen.getByTestId('tile-p2')).toBeInTheDocument();
        expect(screen.queryByTestId('tile-p3')).not.toBeInTheDocument();
        const badge = screen.getByTestId('tile-strip-overflow');
        expect(badge.textContent).toBe('+3');
        expect(renderedWidth(2, true)).toBeLessThanOrEqual(DEFAULT_STRIP_WIDTH);
    });

    it('shows all 4 tiles when the strip is wide enough, and overflow beyond 4', () => {
        const clientWidth = jest.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600);
        try {
            const {unmount} = renderStrip(makeStore(makeParticipants(['p1', 'p2', 'p3', 'p4'])));
            expect(screen.getByTestId('tile-p1')).toBeInTheDocument();
            expect(screen.getByTestId('tile-p2')).toBeInTheDocument();
            expect(screen.getByTestId('tile-p3')).toBeInTheDocument();
            expect(screen.getByTestId('tile-p4')).toBeInTheDocument();
            expect(screen.queryByTestId('tile-strip-overflow')).not.toBeInTheDocument();
            unmount();

            renderStrip(makeStore(makeParticipants(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'])));
            expect(screen.getByTestId('tile-p1')).toBeInTheDocument();
            expect(screen.getByTestId('tile-p2')).toBeInTheDocument();
            expect(screen.getByTestId('tile-p3')).toBeInTheDocument();
            expect(screen.queryByTestId('tile-p4')).not.toBeInTheDocument();
            const badge = screen.getByTestId('tile-strip-overflow');
            expect(badge.textContent).toBe('+4');
        } finally {
            clientWidth.mockRestore();
        }
    });

    it('applies the tone class', () => {
        const store = makeStore(makeParticipants(['p1']));
        const {unmount} = renderStrip(store);
        expect(document.querySelector('.opentalk-tile-strip')).toHaveClass('ot-tile-strip--widget');
        unmount();

        renderStrip(store, {tone: 'expanded'});
        expect(document.querySelector('.opentalk-tile-strip')).toHaveClass('ot-tile-strip--expanded');
    });

    it('applies data-speaking="true" and names the speaking state for a speaking participant', () => {
        const byId = {
            sp1: {id: 'sp1', displayName: 'Alice Bob'},
            sp2: {id: 'sp2', displayName: 'Charlie Doe'},
        };
        const store = makeStore({byId, order: ['sp1', 'sp2']}, {activeSpeakers: ['sp1']});
        renderStrip(store);
        const speakingTile = screen.getByTestId('tile-sp1');
        expect(speakingTile).toHaveAttribute('data-speaking', 'true');
        expect(screen.getByRole('group', {name: 'Alice Bob speaking'})).toBe(speakingTile);
        const quietTile = screen.getByTestId('tile-sp2');
        expect(quietTile).not.toHaveAttribute('data-speaking');
        expect(screen.getByRole('group', {name: 'Charlie Doe'})).toBe(quietTile);
    });

    it('localizes the speaking state in the accessible name', () => {
        const byId = {sp1: {id: 'sp1', displayName: 'Alice'}};
        renderStrip(makeStore({byId, order: ['sp1']}, {activeSpeakers: ['sp1']}, 'de'));
        expect(screen.getByRole('group', {name: 'Alice spricht'})).toBeInTheDocument();
    });

    it('renders a <video> element when videoTrackId is in the store and registry has the track', () => {
        const byId = {v1: {id: 'v1', displayName: 'Video User'}};
        const store = makeStore(
            {byId, order: ['v1']},
            {perParticipant: {v1: {videoTrackId: 'track-v1'}}},
        );
        renderStrip(store);
        expect(screen.getByTestId('tile-video-v1')).toBeInTheDocument();
    });

    it('shows initials for a camera the participant muted but still publishes', () => {
        const byId = {v1: {id: 'v1', displayName: 'Video User', cameraOff: true}};
        const store = makeStore(
            {byId, order: ['v1']},
            {perParticipant: {v1: {videoTrackId: 'track-v1'}}},
        );
        renderStrip(store);
        expect(screen.queryByTestId('tile-video-v1')).not.toBeInTheDocument();
        expect(screen.getByText('VU')).toBeInTheDocument();
    });

    it('falls back to initials when videoTrackId exists in store but registry has no track', () => {
        (trackRegistry.get as jest.Mock).mockImplementation(() => undefined);

        const byId = {nv1: {id: 'nv1', displayName: 'No Video'}};
        const store = makeStore(
            {byId, order: ['nv1']},
            {perParticipant: {nv1: {videoTrackId: 'missing-track'}}},
        );
        renderStrip(store);

        expect(screen.queryByTestId('tile-video-nv1')).not.toBeInTheDocument();
        expect(screen.getByText('NV')).toBeInTheDocument();
    });
});
