import {initialsOf} from './initials';

describe('initialsOf', () => {
    it('takes the first letters of the first two words, or two letters of a single word', () => {
        expect(initialsOf('Alice Tester')).toBe('AT');
        expect(initialsOf('  anna  maria  berg ')).toBe('AM');
        expect(initialsOf('bob')).toBe('BO');
        expect(initialsOf('')).toBe('');
        expect(initialsOf(undefined)).toBe('');
    });
});
