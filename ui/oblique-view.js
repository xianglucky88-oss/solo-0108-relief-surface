import {buildGeometry, shadeGeometry} from '../domain/render.js';
import {paint} from './raster-io.js';

// 透明斜视稿视图：几何缓存只在网格/相机/子样变化时重建，墨或灯变化只重着色。
export class ObliqueView {
  constructor(canvas) { this.canvas = canvas; this.geometry = null; }

  // 网格、相机、视口或子样变化：重新做射线求交（墨不改覆盖和拾取，结果与墨无关）。
  rebuild(scene) {
    this.geometry = buildGeometry(scene.mesh, scene.oblique, scene.port, scene.order.samples);
    this.shade(scene);
  }

  // 灯或墨变化：只按当前朝上法线与墨状态重着色。
  shade(scene) {
    if (!this.geometry) return this.rebuild(scene);
    paint(this.canvas, shadeGeometry(scene.mesh, this.geometry, scene.light));
  }
}
