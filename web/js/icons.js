/**
 * Clean 1.75px-stroke vector icons constructed via DOM SVG helpers (zero innerHTML).
 */

import { svgEl } from './dom.js';

const ICON_PATHS = {
  car: [
    ['path', { d: 'M5 17h14v-5l-2-5H7l-2 5v5z' }],
    ['circle', { cx: '7.5', cy: '17', r: '1.5' }],
    ['circle', { cx: '16.5', cy: '17', r: '1.5' }],
    ['path', { d: 'M5 12h14' }]
  ],
  bus: [
    ['rect', { x: '4', y: '4', width: '16', height: '14', rx: '2' }],
    ['path', { d: 'M4 11h16M8 18v2M16 18v2' }],
    ['circle', { cx: '8', cy: '14.5', r: '1' }],
    ['circle', { cx: '16', cy: '14.5', r: '1' }]
  ],
  train: [
    ['rect', { x: '5', y: '3', width: '14', height: '14', rx: '3' }],
    ['path', { d: 'M5 11h14M12 3v8M8 17l-2 4M16 17l2 4' }],
    ['circle', { cx: '8.5', cy: '14', r: '1' }],
    ['circle', { cx: '15.5', cy: '14', r: '1' }]
  ],
  flight: [
    ['path', { d: 'M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z' }]
  ],
  bike: [
    ['circle', { cx: '5.5', cy: '17.5', r: '3.5' }],
    ['circle', { cx: '18.5', cy: '17.5', r: '3.5' }],
    ['path', { d: 'M15 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm-3 11.5V14l-3-3 4-3 2 3h2' }]
  ],
  walk: [
    ['circle', { cx: '13', cy: '4', r: '2' }],
    ['path', { d: 'm10 21 2-6 3 2v4M7 13l3-4 4 1 3 3' }]
  ],
  mapPin: [
    ['path', { d: 'M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z' }],
    ['circle', { cx: '12', cy: '10', r: '3' }]
  ],
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  edit: [['path', { d: 'M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z' }]],
  trash: [['path', { d: 'M3 6h18M8 6V4h8v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6' }]],
  arrowUp: [['path', { d: 'm18 15-6-6-6 6' }]],
  arrowDown: [['path', { d: 'm6 9 6 6 6-6' }]],
  arrowRight: [['path', { d: 'M5 12h14M12 5l7 7-7 7' }]],
  copy: [
    ['rect', { x: '9', y: '9', width: '13', height: '13', rx: '2' }],
    ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }]
  ],
  check: [['path', { d: 'M20 6 9 17l-5-5' }]],
  refresh: [
    ['path', { d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }],
    ['path', { d: 'M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }],
    ['path', { d: 'M8 16H3v5' }]
  ],
  utensils: [
    ['path', { d: 'M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2v0a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7' }]
  ],
  bed: [
    ['path', { d: 'M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9' }]
  ],
  compass: [
    ['circle', { cx: '12', cy: '12', r: '10' }],
    ['polygon', { points: '16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76' }]
  ],
  checkSquare: [
    ['path', { d: 'm9 11 3 3L22 4' }],
    ['path', { d: 'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11' }]
  ],
  receipt: [
    ['path', { d: 'M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z' }],
    ['path', { d: 'M8 7h8M8 11h8M8 15h5' }]
  ],
  users: [
    ['path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }],
    ['circle', { cx: '9', cy: '7', r: '4' }],
    ['path', { d: 'M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75' }]
  ],
  download: [
    ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3' }]
  ],
  printer: [
    ['polyline', { points: '6 9 6 2 18 2 18 9' }],
    ['path', { d: 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2' }],
    ['rect', { x: '6', y: '14', width: '12', height: '8' }]
  ],
  sliders: [
    ['line', { x1: '4', y1: '21', x2: '4', y2: '14' }],
    ['line', { x1: '4', y1: '10', x2: '4', y2: '3' }],
    ['line', { x1: '12', y1: '21', x2: '12', y2: '12' }],
    ['line', { x1: '12', y1: '8', x2: '12', y2: '3' }],
    ['line', { x1: '20', y1: '21', x2: '20', y2: '16' }],
    ['line', { x1: '20', y1: '12', x2: '20', y2: '3' }],
    ['line', { x1: '2', y1: '14', x2: '6', y2: '14' }],
    ['line', { x1: '10', y1: '8', x2: '14', y2: '8' }],
    ['line', { x1: '18', y1: '16', x2: '22', y2: '16' }]
  ]
};

export function icon(name, size = 15) {
  const shapes = ICON_PATHS[name] || ICON_PATHS.mapPin;
  return svgEl(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.9,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
      class: 'ui-icon'
    },
    ...shapes.map(([tag, attrs]) => svgEl(tag, attrs))
  );
}
