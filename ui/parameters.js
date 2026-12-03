import {bounded} from './numbers.js';
export function parameters(form){const e=form.elements;return {threshold:bounded(e.threshold,1,255,true),width:bounded(e.width,1,64),depth:bounded(e.depth,0.25,30),shape:e.shape.value};}
