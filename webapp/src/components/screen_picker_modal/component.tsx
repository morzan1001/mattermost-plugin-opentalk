import type React from 'react';
import {useEffect, useState} from 'react';

import './component.css';

import type {DesktopSource} from '../../conference/livekit/desktop_capturer';
import {subscribeScreenPicker, resolveScreenPicker} from '../../conference/livekit/screen_picker';
import {useT} from '../../util/i18n';
import {Dialog} from '../ui/dialog';

const ScreenPickerModal: React.FC = () => {
    const [open, setOpen] = useState(false);
    const [sources, setSources] = useState<DesktopSource[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const t = useT();

    useEffect(() => {
        return subscribeScreenPicker((s) => {
            setOpen(s.open);
            setSources(s.sources);
            setSelectedId((current) => (s.open && s.sources.some((source) => source.id === current) ? current : null));
        });
    }, []);

    const cancel = () => resolveScreenPicker(null);
    const share = () => {
        if (selectedId !== null) {
            resolveScreenPicker(selectedId);
        }
    };

    return (
        <Dialog
            open={open}
            onClose={cancel}
            title={t({de: 'Bildschirm oder Fenster auswählen', en: 'Select screen or window'})}
            width={832}
            testId='screen-picker-modal'
            footer={(
                <>
                    <button
                        type='button'
                        className='btn btn-tertiary'
                        onClick={cancel}
                    >
                        {t({de: 'Abbrechen', en: 'Cancel'})}
                    </button>
                    <button
                        type='button'
                        className='btn btn-primary'
                        data-testid='screen-picker-share'
                        disabled={selectedId === null}
                        onClick={share}
                    >
                        {t({de: 'Teilen', en: 'Share'})}
                    </button>
                </>
            )}
        >
            {sources.length === 0 ? (
                <p className='ot-screen-picker__empty'>
                    {t({de: 'Keine Bildschirme oder Fenster verfügbar.', en: 'No screens or windows available.'})}
                </p>
            ) : (
                <div className='ot-screen-picker__grid'>
                    {sources.map((s) => (
                        <button
                            key={s.id}
                            type='button'
                            className='ot-screen-picker__tile'
                            aria-pressed={selectedId === s.id}
                            onClick={() => setSelectedId(s.id)}
                            onDoubleClick={() => resolveScreenPicker(s.id)}
                            data-testid={`screen-picker-tile-${s.id}`}
                        >
                            {s.thumbnailURL ? (
                                <img
                                    className='ot-screen-picker__thumb'
                                    src={s.thumbnailURL}
                                    alt=''
                                />
                            ) : (
                                <div
                                    className='ot-screen-picker__thumb ot-screen-picker__thumb--empty'
                                    aria-hidden='true'
                                />
                            )}
                            <span className='ot-screen-picker__label'>{s.name || s.id}</span>
                        </button>
                    ))}
                </div>
            )}
        </Dialog>
    );
};

export default ScreenPickerModal;
