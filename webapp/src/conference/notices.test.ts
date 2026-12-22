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
        ['meeting_active', 409, 'A call is already running in this channel'],
        ['forbidden', 403, 'You cannot do that in this channel. Please contact a channel administrator.'],
        ['guests_not_allowed', 403, 'The host\'s OpenTalk plan does not allow guests. Please contact your system administrator.'],
    ])('explains the plugin code %s', (code, status, text) => {
        expect(noticeOf(new RestError(status, code)).message).toBe(`Failed: ${text}`);
    });

    it('shows the status of an answer without a known code and suggests the next step', () => {
        expect(noticeOf(new RestError(502)).message).toBe('Failed: The server answered with an error (HTTP 502). Try again; if it persists, contact your system administrator.');
    });

    it('names the next step when the request could not be made at all', () => {
        expect(noticeOf(new TypeError('Failed to fetch')).message).toBe('Failed: The request failed. Check your connection and try again');
    });
});
