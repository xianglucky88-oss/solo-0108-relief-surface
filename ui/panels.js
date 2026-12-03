import {preview} from '../domain/preview.js';
import {paint} from './raster-io.js';
export function updateMaps(height,normal,result){paint(height,result.heightMap);paint(normal,result.normalMap);}
export function updateLight(canvas,result,azimuth,elevation){paint(canvas,preview(result,azimuth,elevation));}
