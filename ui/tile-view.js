import {preview} from '../domain/preview.js';

export function putTileData(canvas, data, tile) {
  const context = canvas.getContext('2d');
  const imageData = new ImageData(data, tile.w, tile.h);
  context.putImageData(imageData, tile.x0, tile.y0);
}

export function paintHeightTile(canvas, tile) {
  putTileData(canvas, tile.heightMap, tile);
}

export function paintNormalTile(canvas, tile) {
  putTileData(canvas, tile.normalMap, tile);
}

export function paintPreviewTile(canvas, tile, azimuth, elevation) {
  const image = preview({
    width: tile.w,
    height: tile.h,
    mask: tile.mask,
    normals: tile.normals,
  }, azimuth, elevation);
  putTileData(canvas, image.data, tile);
}

export function renderAllMaps(editor, heightCanvas, normalCanvas) {
  editor.eachTile((tile, changes) => {
    if (changes.height) paintHeightTile(heightCanvas, tile);
    if (changes.normal) paintNormalTile(normalCanvas, tile);
  });
}

export function renderAllPreview(editor, canvas, azimuth, elevation) {
  editor.eachTile(tile => paintPreviewTile(canvas, tile, azimuth, elevation));
}

export function paintDirtyTilePair(heightCanvas, normalCanvas, tile, changes) {
  if (changes?.height) paintHeightTile(heightCanvas, tile);
  if (changes?.normal) paintNormalTile(normalCanvas, tile);
}
