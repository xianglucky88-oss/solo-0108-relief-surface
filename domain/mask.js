export function mask(coverage,threshold){return coverage.map(value=>Number(value>=threshold));}
