export interface PathTile {
  x: number;
  y: number;
  dir: number;
}

export function dirTo(dx: number, dy: number): number {
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 1 : 3;
  return dy > 0 ? 2 : 0;
}

/**
 * L-shaped conveyor path from (x0, y0) to (x1, y1). Each tile points at the next;
 * the last tile keeps the direction of travel, or `endDir` when given.
 */
export function lPath(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  horizontalFirst: boolean,
  startDir = 1,
  endDir?: number,
): PathTile[] {
  const pts: [number, number][] = [[x0, y0]];
  let x = x0;
  let y = y0;
  const stepX = () => {
    while (x !== x1) {
      x += Math.sign(x1 - x);
      pts.push([x, y]);
    }
  };
  const stepY = () => {
    while (y !== y1) {
      y += Math.sign(y1 - y);
      pts.push([x, y]);
    }
  };
  if (horizontalFirst) {
    stepX();
    stepY();
  } else {
    stepY();
    stepX();
  }
  return pts.map(([px, py], i) => {
    let dir: number;
    if (i === pts.length - 1 && endDir !== undefined) dir = endDir;
    else if (i < pts.length - 1) dir = dirTo(pts[i + 1][0] - px, pts[i + 1][1] - py);
    else if (i > 0) dir = dirTo(px - pts[i - 1][0], py - pts[i - 1][1]);
    else dir = startDir;
    return { x: px, y: py, dir };
  });
}
