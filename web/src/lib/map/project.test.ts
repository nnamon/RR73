import { describe, expect, it } from 'vitest';
import { bearingDeg, distanceKm, EARTH_RADIUS_KM, gridCentre, type LatLon } from '../reference/grid';
import { readOutlines } from './land';
import { Projection, capRing, toLines, type Lines, type PathSink } from './project';

/** Records an outline as polygons of points. */
class Recorder implements PathSink {
  readonly rings: [number, number][][] = [];
  moveTo(x: number, y: number) {
    this.rings.push([[x, y]]);
  }
  lineTo(x: number, y: number) {
    this.rings[this.rings.length - 1].push([x, y]);
  }
  closePath() {}
}

/** Even-odd test of a point against the drawn outline, the disc's edge added when it is inside out. */
function painted(lines: Lines, p: Projection): (at: LatLon) => boolean {
  const rec = new Recorder();
  const flipped = p.trace(lines, true, rec);
  return (at) => {
    const [x, y] = p.forward(at);
    let inside = flipped;
    for (const r of rec.rings)
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i];
        const [xj, yj] = r[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
    return inside;
  };
}

const at = (lat: number, lon: number): LatLon => ({ lat, lon });
const SINGAPORE = gridCentre('OJ11')!;

describe('the map projection', () => {
  it('keeps distance and bearing from the centre true', () => {
    for (const centre of [SINGAPORE, at(51.5, -0.1), at(-41.3, 174.8), at(89, 0), at(0, 179.5)]) {
      const p = new Projection(centre);
      for (const to of [at(35.6, 139.7), at(40.7, -74), at(-33.9, 18.4), at(-78, 166), at(1.4, 104), at(64, -21.9)]) {
        const [x, y] = p.forward(to);
        expect(Math.hypot(x, y) * EARTH_RADIUS_KM).toBeCloseTo(distanceKm(centre, to), 3);
        const bearing = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
        expect(Math.abs(((bearing - bearingDeg(centre, to) + 540) % 360) - 180)).toBeLessThan(1e-6);
      }
    }
  });

  it('goes back from the map to the position, and off the edge to none', () => {
    const p = new Projection(SINGAPORE);
    for (const to of [at(35.6, 139.7), at(-55, -70), at(80, 10), at(0, -76)]) {
      const back = p.inverse(...p.forward(to))!;
      expect(back.lat).toBeCloseTo(to.lat, 6);
      expect(back.lon).toBeCloseTo(to.lon, 6);
    }
    expect(p.inverse(0, 0)).toEqual(SINGAPORE);
    expect(p.inverse(Math.PI, 0.1)).toBeNull();
  });

  it('follows the great circle on long steps', () => {
    const rec = new Recorder();
    const p = new Projection(at(0, 0));
    p.trace(toLines([[at(50, -60), at(50, 60)]]), false, rec);
    const line = rec.rings[0];
    expect(line.length).toBeGreaterThan(8);
    // The great circle between them passes north of 50°: 67.2° at its top.
    const top = Math.max(...line.map(([x, y]) => p.inverse(x, y)!.lat));
    expect(top).toBeGreaterThan(66.9);
    expect(top).toBeLessThan(67.3);
  });
});

describe('the outlines on the map', () => {
  // Places well inside land and sea at the outlines' detail.
  const LAND: Record<string, LatLon> = {
    Kansas: at(38.5, -98), Amazon: at(-5, -60), Patagonia: at(-45, -70), Sahara: at(23, 10), Congo: at(-2, 23), Kalahari: at(-23, 22), Madagascar: at(-19, 46.7),
    Poland: at(52, 20), Siberia: at(62, 105), Chukotka: at(67, 179), 'Chukotka west of the date line': at(67, -179), Kazakhstan: at(48, 68), Tibet: at(32, 88), India: at(22, 78),
    Borneo: at(1, 114), Honshu: at(36.2, 138), Outback: at(-25, 134), 'South Island': at(-44, 170.5), Greenland: at(72, -40), Baffin: at(68, -72), Alaska: at(65, -153),
    'East Antarctica': at(-80, 90), 'West Antarctica': at(-79, -110), 'the South Pole': at(-89.5, 30), Iceland: at(65, -19), England: at(52.5, -1.5),
  };
  const SEA: Record<string, LatLon> = {
    'North Atlantic': at(40, -40), 'South Atlantic': at(-30, -15), 'Gulf of Mexico': at(25, -90), 'North Pacific': at(30, -160), 'South Pacific': at(-40, -120), 'Date line': at(5, 180),
    'Indian Ocean': at(-20, 80), 'Bay of Bengal': at(14, 88), 'South China Sea': at(13, 114), 'Tasman Sea': at(-38, 162), 'Southern Ocean': at(-60, 20), 'Arctic Ocean': at(86, 0), 'North Pole': at(89.9, 0),
    Mediterranean: at(34, 25), 'Black Sea': at(43, 34), 'North Sea': at(56, 3), 'Hudson Bay': at(60, -86), 'Baltic': at(57.5, 19.5), 'Caribbean': at(15, -75),
  };
  // Centres whose antipode is sea, land (New Zealand for Spain, China for Argentina, Antarctica for
  // the Arctic), on the poles and on the date line.
  const CENTRES: Record<string, LatLon> = {
    Singapore: SINGAPORE, London: at(51.5, -0.1), 'New York': at(40.7, -74), Tokyo: at(35.7, 139.7), Sydney: at(-33.9, 151.2), Madrid: at(40.4, -3.7), Wellington: at(-41.3, 174.8),
    'Buenos Aires': at(-34.6, -58.4), Mohe: at(53, 122), Kansas: at(38.5, -98), Svalbard: at(78.2, 15.6), 'the North Pole': at(90, 0), 'the South Pole': at(-90, 0), Fiji: at(-17.8, 180), Quito: at(-0.2, -78.5),
    Santiago: at(-33.4, -70.7), Perth: at(-31.9, 115.9), Nairobi: at(-1.3, 36.8),
  };

  it.each(Object.entries(CENTRES))('paints land and sea right around %s', (_, centre) => {
    const isLand = painted(readOutlines().land, new Projection(centre));
    expect(Object.entries(LAND).filter(([, p]) => !isLand(p)).map(([n]) => n)).toEqual([]);
    expect(Object.entries(SEA).filter(([, p]) => isLand(p)).map(([n]) => n)).toEqual([]);
  });

  // 300 places spread evenly over the Earth, and which are land as drawn around Singapore.
  const SPREAD = Array.from({ length: 300 }, (_, i) => at((Math.asin(1 - (2 * i + 1) / 300) * 180) / Math.PI, ((i * 137.50776) % 360) - 180));
  const isLandHere = painted(readOutlines().land, new Projection(SINGAPORE));
  const FROM_SINGAPORE = SPREAD.map(isLandHere);
  const wrong = (centre: LatLon) => {
    const isLand = painted(readOutlines().land, new Projection(centre));
    return SPREAD.filter((p, i) => isLand(p) !== FROM_SINGAPORE[i]).length;
  };

  it.each(['IO42', 'GF09', 'GH06', 'FG58', 'FJ56', 'GI19', 'IM64', 'ON26', 'IN71qn'])('paints land and sea right around %s, opposite a coastline', (grid) => {
    expect(wrong(gridCentre(grid)!)).toBeLessThanOrEqual(1);
  });

  it('paints them right with the far side a metre from a coastline, on it and on a corner of it', () => {
    const { land } = readOutlines();
    const vertex = (i: number) => [...land.xyz.subarray(3 * i, 3 * i + 3)];
    const opposite = (v: number[]): LatLon => {
      const l = Math.hypot(...v);
      return { lat: (Math.asin(-v[2] / l) * 180) / Math.PI, lon: (Math.atan2(-v[1], -v[0]) * 180) / Math.PI };
    };
    // On the longest outline, America's or Eurasia's.
    const ring = [...Array(land.starts.length - 1).keys()].reduce((a, b) => (land.starts[b + 1] - land.starts[b] > land.starts[a + 1] - land.starts[a] ? b : a));
    for (const part of [0.1, 0.35, 0.6, 0.85]) {
      const i = Math.floor(land.starts[ring] + part * (land.starts[ring + 1] - land.starts[ring]));
      const [a, b] = [vertex(i), vertex(i + 1)];
      const middle = a.map((x, k) => (x + b[k]) / 2);
      // To the side of the coastline: 1 m is 1.6e-7 of the Earth's radius.
      const side = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const l = Math.hypot(...side);
      for (const off of [-1.6e-7, 0, 1.6e-7]) expect([i, off, wrong(opposite(middle.map((x, k) => x + (off * side[k]) / l)))]).toEqual([i, off, expect.toSatisfy((n: number) => n <= 1)]);
      expect([i, 'corner', wrong(opposite(a))]).toEqual([i, 'corner', expect.toSatisfy((n: number) => n <= 1)]);
    }
  });

  it('shows the Caspian Sea and small islands', () => {
    const { land } = readOutlines();
    const isLand = painted(land, new Projection(at(42, 40)));
    expect(isLand(at(42, 50.5))).toBe(false);
    // Christmas Island, 135 km², has an outline of its own.
    const p = new Projection(at(-10.5, 105.6));
    const near = [...Array(land.starts.length - 1).keys()].filter((i) => {
      const o = land.starts[i] * 3;
      const v = { lat: (Math.asin(land.xyz[o + 2]) * 180) / Math.PI, lon: (Math.atan2(land.xyz[o + 1], land.xyz[o]) * 180) / Math.PI };
      return Math.hypot(...p.forward(v)) * EARTH_RADIUS_KM < 40;
    });
    expect(near).toHaveLength(1);
  });

  it.each([90, 84, 72])('paints a circle of %i° right wherever its middle is', (radius) => {
    const p = new Projection(SINGAPORE);
    for (const middle of [SINGAPORE, at(-1.5, -76), at(23, 60), at(-23, -160), at(80, 0)]) {
      const inCap = painted(capRing(middle, radius), p);
      for (const [name, place] of Object.entries({ ...LAND, ...SEA })) {
        const deg = (distanceKm(middle, place) / EARTH_RADIUS_KM) * (180 / Math.PI);
        if (Math.abs(deg - radius) > 1.5) expect([name, inCap(place)]).toEqual([name, deg < radius]);
      }
    }
  });

  it('paints a circle right whose edge passes the far side', () => {
    const p = new Projection(SINGAPORE);
    // The far side is 90° from this middle, less `off`: 1e-7 is 64 cm.
    for (const off of [-1e-3, -1e-5, -1e-7, 0, 1e-7, 1e-5, 1e-3]) {
      const middle = p.inverse(0.6 * (Math.PI / 2 + off), 0.8 * (Math.PI / 2 + off))!;
      const inCap = painted(capRing(middle, 90), p);
      for (const [name, place] of Object.entries({ ...LAND, ...SEA })) {
        const deg = (distanceKm(middle, place) / EARTH_RADIUS_KM) * (180 / Math.PI);
        if (Math.abs(deg - 90) > 1.5) expect([off, name, inCap(place)]).toEqual([off, name, deg < 90]);
      }
    }
  });
});
