import {isPopoutWindow} from './popouts';

describe('isPopoutWindow', () => {
    afterEach(() => {
        delete window.WebappUtils;
    });

    it('is false when Mattermost publishes no popout utils', () => {
        expect(isPopoutWindow()).toBe(false);
    });

    it('is false without the isPopoutWindow method', () => {
        window.WebappUtils = {popouts: {}};
        expect(isPopoutWindow()).toBe(false);
    });

    it('asks Mattermost whether this is a popout window', () => {
        const isPopout = jest.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
        window.WebappUtils = {popouts: {isPopoutWindow: isPopout}};

        expect(isPopoutWindow()).toBe(true);
        expect(isPopoutWindow()).toBe(false);
        expect(isPopout).toHaveBeenCalledTimes(2);
    });
});
