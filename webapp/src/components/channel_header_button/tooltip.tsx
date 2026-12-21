import type React from 'react';

import {useT} from '../../util/i18n';

// A component rather than a string, so the tooltip follows a language change without a reload.
const StartMeetingTooltip: React.FC = () => {
    const t = useT();
    return <>{t({de: 'OpenTalk-Meeting starten', en: 'Start OpenTalk meeting'})}</>;
};

export default StartMeetingTooltip;
