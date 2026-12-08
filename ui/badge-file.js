import {badgeReport, profileReport} from '../domain/badge-report.js';
import {saveJson} from './save.js';

export function saveBadgeReport(result) { saveJson(badgeReport(result), '起棱工坊-成品.json'); }
export function saveSection(result) { saveJson(profileReport(result), '起棱工坊-剖面.json'); }
