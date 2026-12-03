import {report} from '../domain/report.js';
import {saveJson} from './save.js';
export function saveReport(result){saveJson(report(result),'起棱工坊-贴图.json');}
