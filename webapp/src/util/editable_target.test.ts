import {isEditableTarget} from './editable_target';

describe('isEditableTarget', () => {
    it('treats text fields and content-editable regions as editable', () => {
        const input = document.createElement('input');
        const textarea = document.createElement('textarea');
        const editor = document.createElement('div');
        editor.setAttribute('contenteditable', 'true');
        const inside = document.createElement('span');
        editor.appendChild(inside);

        expect(isEditableTarget(input)).toBe(true);
        expect(isEditableTarget(textarea)).toBe(true);
        expect(isEditableTarget(inside)).toBe(true);
    });

    it('leaves buttons, toggles and the page itself to the shortcuts', () => {
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';

        expect(isEditableTarget(document.createElement('button'))).toBe(false);
        expect(isEditableTarget(checkbox)).toBe(false);
        expect(isEditableTarget(document.body)).toBe(false);
        expect(isEditableTarget(window)).toBe(false);
        expect(isEditableTarget(null)).toBe(false);
    });
});
