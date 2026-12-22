import {measureChannelColumn} from './use_channel_column';

function rect(left: number, width: number): DOMRect {
    return {
        left,
        width,
        right: left + width,
        top: 0,
        height: 0,
        bottom: 0,
        x: left,
        y: 0,
        toJSON: () => ({}),
    } as DOMRect;
}

function addColumnElement(id: string, bounds: DOMRect): HTMLDivElement {
    const el = document.createElement('div');
    el.id = id;
    el.getBoundingClientRect = () => bounds;
    document.body.appendChild(el);
    return el;
}

describe('measureChannelColumn', () => {
    afterEach(() => {
        document.getElementById('channel_view')?.remove();
        document.getElementById('sidebar-right')?.remove();
    });

    it('returns null when the channel view is absent', () => {
        expect(measureChannelColumn()).toBeNull();
    });

    it('returns the channel view span when no RHS is open', () => {
        addColumnElement('channel_view', rect(240, 800));
        expect(measureChannelColumn()).toEqual({left: 240, width: 800, host: 'channel'});
    });

    it('keeps the full channel column when the RHS sits beside it as its own column', () => {
        addColumnElement('channel_view', rect(240, 800));
        addColumnElement('sidebar-right', rect(1040, 400));
        expect(measureChannelColumn()).toEqual({left: 240, width: 800, host: 'channel'});
    });

    it('narrows to the channel column when an overlay RHS covers its right edge', () => {
        addColumnElement('channel_view', rect(240, 800));
        addColumnElement('sidebar-right', rect(640, 400));
        expect(measureChannelColumn()).toEqual({left: 240, width: 400, host: 'channel'});
    });

    it('stays inside the channel view when an overlay RHS leaves only a sliver', () => {
        addColumnElement('channel_view', rect(240, 800));
        addColumnElement('sidebar-right', rect(300, 500));
        const column = measureChannelColumn();
        expect(column).toEqual({left: 240, width: 60, host: 'channel'});
        expect(column!.left).toBeGreaterThanOrEqual(240);
    });

    it('does not grow past the viewport when the visible part left of an overlay RHS is narrow', () => {
        addColumnElement('channel_view', rect(0, 800));
        addColumnElement('sidebar-right', rect(100, 700));
        expect(measureChannelColumn()).toEqual({left: 0, width: 100, host: 'channel'});
    });

    it('moves into a full-width overlay RHS at the 600px mobile layout', () => {
        addColumnElement('channel_view', rect(0, 600));
        addColumnElement('sidebar-right', rect(0, 600));
        expect(measureChannelColumn()).toEqual({left: 0, width: 600, host: 'rhs'});
    });

    it('follows an overlay RHS that does not start at the same left edge as the channel view', () => {
        addColumnElement('channel_view', rect(240, 800));
        addColumnElement('sidebar-right', rect(200, 900));
        expect(measureChannelColumn()).toEqual({left: 200, width: 900, host: 'rhs'});
    });

    it('ignores a zero-width RHS', () => {
        addColumnElement('channel_view', rect(240, 800));
        addColumnElement('sidebar-right', rect(1040, 0));
        expect(measureChannelColumn()).toEqual({left: 240, width: 800, host: 'channel'});
    });
});
