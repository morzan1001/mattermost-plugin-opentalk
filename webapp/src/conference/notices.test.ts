import {reportFailure} from './notices';

import {RestError} from '../client/rest';

function noticeOf(err: unknown): {message: string; action?: string} {
    const dispatch = jest.fn();
    reportFailure(dispatch, {de: 'Fehlgeschlagen', en: 'Failed'}, err);
    const set = dispatch.mock.calls.map(([a]) => a).find((a) => a.type === 'opentalk/notice/set');
    return set.payload;
}

describe('reportFailure', () => {
    it.each([
        ['bad_request', 400, 'The server did not understand the request. Reload the page and try again.'],
        ['not_configured', 503, 'The OpenTalk plugin is not set up yet. Please contact your system administrator.'],
        ['internal_error', 500, 'Mattermost could not process the request. The Mattermost server log has the details.'],
        ['meeting_active', 409, 'A meeting is already running in this channel'],
    ])('explains the plugin code %s', (code, status, text) => {
        expect(noticeOf(new RestError(status, code)).message).toBe(`Failed: ${text}`);
    });

    it('shows the status of an answer without a known code', () => {
        expect(noticeOf(new RestError(502)).message).toBe('Failed: Unexpected response from the server (HTTP 502)');
    });
});
