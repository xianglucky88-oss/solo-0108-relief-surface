import {validateOrder} from '../domain/workorder.js';

// 从工单表单读取并校验参数（毫米格距、范围、子样、笔半径、法线夹角限、视线与光向）。
export function orderForm(form, light) {
  const e = form.elements;
  const num = (name, min, max, integer = false) => {
    const n = Number(e[name].value);
    if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
      throw new Error(`工单参数 ${name} 须为 ${min}–${max} 之间${integer ? '的整数' : '的数值'}。`);
    }
    return n;
  };
  return validateOrder({
    pitch: num('pitch', 0.01, 100),
    width: num('width', 64, 2048, true),
    samples: num('samples', 1, 8, true),
    radius: num('radius', 0.01, 1000),
    crease: num('crease', 0, 180),
    viewAzimuth: Number(light.viewAzimuth),
    viewElevation: Number(light.viewElevation),
    azimuth: Number(light.azimuth),
    elevation: Number(light.elevation)
  });
}
