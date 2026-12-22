import {startHeartbeat, stopHeartbeat} from './heartbeat';

import {heartbeat, RestError} from '../client/rest';

jest.mock('../client/rest', () => ({
    ...jest.requireActual('../client/rest'),
    heartbeat: jest.fn(),
}));

const mockHeartbeat = jest.mocked(heartbeat);

async function flush(): Promise<void> {
    for (let i = 0; i < 3; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
}

describe('heartbeat ticker', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        jest.useFakeTimers();
        mockHeartbeat.mockReset();
        mockHeartbeat.mockResolvedValue(undefined);
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        stopHeartbeat();
        warn.mockRestore();
        jest.useRealTimers();
    });

    it('beats at once and every 30 seconds', () => {
        startHeartbeat('ch-1', 'room-1', jest.fn());
        expect(mockHeartbeat).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(60 * 1000);

        expect(mockHeartbeat).toHaveBeenCalledTimes(3);
        expect(mockHeartbeat).toHaveBeenCalledWith('ch-1', 'room-1');
    });

    it.each([401, 403])('stops and reports once when the server answers %i', async (status) => {
        const onRejected = jest.fn();
        const err = new RestError(status, status === 401 ? 'unauthorized' : 'forbidden');
        mockHeartbeat.mockRejectedValue(err);

        startHeartbeat('ch-1', 'room-1', onRejected);
        await flush();
        jest.advanceTimersByTime(90 * 1000);
        await flush();

        expect(onRejected).toHaveBeenCalledTimes(1);
        expect(onRejected).toHaveBeenCalledWith(err);
        expect(mockHeartbeat).toHaveBeenCalledTimes(1);
    });

    it('keeps beating through a transient failure and logs the first one too', async () => {
        const onRejected = jest.fn();
        mockHeartbeat.mockRejectedValueOnce(new RestError(503));

        startHeartbeat('ch-1', 'room-1', onRejected);
        await flush();
        jest.advanceTimersByTime(30 * 1000);

        expect(warn).toHaveBeenCalledTimes(1);
        expect(onRejected).not.toHaveBeenCalled();
        expect(mockHeartbeat).toHaveBeenCalledTimes(2);
    });

    it('ignores a rejection that arrives after a newer call started its own ticker', async () => {
        let rejectFirst!: (e: unknown) => void;
        mockHeartbeat.mockReturnValueOnce(new Promise((_resolve, reject) => {
            rejectFirst = reject;
        }));
        const firstRejected = jest.fn();
        startHeartbeat('ch-1', 'room-1', firstRejected);
        startHeartbeat('ch-2', 'room-2', jest.fn());

        rejectFirst(new RestError(401, 'unauthorized'));
        await flush();
        jest.advanceTimersByTime(30 * 1000);

        expect(firstRejected).not.toHaveBeenCalled();
        expect(mockHeartbeat).toHaveBeenLastCalledWith('ch-2', 'room-2');
        expect(mockHeartbeat).toHaveBeenCalledTimes(3);
    });
});
