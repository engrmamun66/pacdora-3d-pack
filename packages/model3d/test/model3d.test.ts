import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { applyWindows, area, createImportedGenerator, detectFoldSetup, flattenOutline, generateDieline, type DielineGeometry, type FlatDieline } from "@packaging/dieline-engine";
import { buildCartonModel, frontTurnDeg, modelTurnDeg, turnsWhileFolding } from "../src";

const geo = generateDieline("tuck-end-carton", { width: 100, depth: 50, height: 150 });

/** World-space bounds of `o`; updates matrices from the scene root down first. */
const worldBox = (o: THREE.Object3D) => {
  let root = o;
  while (root.parent) root = root.parent;
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(o);
};

describe("buildCartonModel with a ground panel", () => {
  const onFront = { ...geo, foldTree: { ...geo.foldTree, groundId: "front" } };

  it("lays the chosen panel flat on the floor, printed side down, and centres the carton", () => {
    const { object, size } = buildCartonModel(onFront, { progress: 1 });
    // The front panel (100 x 150) is the bottom now, so the carton is 50 tall.
    expect(size.x).toBeCloseTo(100, 4);
    expect(size.y).toBeCloseTo(50, 4);
    expect(size.z).toBeCloseTo(150, 4);
    const box = worldBox(object);
    expect(box.getSize(new THREE.Vector3()).y).toBeCloseTo(50, 4);
    expect(box.getCenter(new THREE.Vector3()).length()).toBeLessThan(1e-4);
    const front = worldBox(object.getObjectByName("front")!);
    expect(front.min.y).toBeCloseTo(-25, 4);
    expect(front.max.y).toBeCloseTo(-25, 4);
  });

  it("keeps the open sheet flat on the floor when the ground panel is not the base", () => {
    const rootId = geo.foldTree.rootId;
    const other = geo.foldTree.panels.find((p) => p.id !== rootId && p.role === "body")?.id ?? geo.foldTree.panels.find((p) => p.id !== rootId)!.id;
    const g = { ...geo, foldTree: { ...geo.foldTree, groundId: other } };
    const flat = buildCartonModel(g, { progress: 0 });
    const flatBox = worldBox(flat.object);
    expect(flatBox.getSize(new THREE.Vector3()).y).toBeLessThan(1);
    expect(flatBox.min.y).toBeCloseTo(-flat.size.y / 2, 3);
    const closed = buildCartonModel(g, { progress: 1 });
    expect(worldBox(closed.object).min.y).toBeCloseTo(-closed.size.y / 2, 3);
  });

  it("keeps the usual orientation when no ground panel is set", () => {
    const { size } = buildCartonModel(geo, { progress: 1 });
    expect(size.y).toBeCloseTo(150, 4);
  });
});

describe("buildCartonModel with a front panel", () => {
  const withIds = (ids: { groundId?: string; frontId?: string }) => ({ ...geo, foldTree: { ...geo.foldTree, ...ids } });
  /** Where the printed side of a panel looks (it faces -z in the flat frame). */
  const looks = (o: THREE.Object3D, id: string) => {
    o.updateMatrixWorld(true);
    return new THREE.Vector3(0, 0, -1).transformDirection(o.getObjectByName(id)!.matrixWorld);
  };

  it.each(["front", "right", "back", "left"])("turns the box so that the %s panel faces the viewer, still upright", (id) => {
    const { object, size } = buildCartonModel(withIds({ frontId: id }), { progress: 1 });
    expect(looks(object, id).z).toBeCloseTo(1, 5);
    const side = id === "right" || id === "left";
    expect([size.x, size.y, size.z].map((v) => Math.round(v))).toEqual(side ? [50, 150, 100] : [100, 150, 50]);
    expect(worldBox(object).getCenter(new THREE.Vector3()).length()).toBeLessThan(1);
  });

  it("keeps the ground panel on the floor while another panel faces the viewer", () => {
    const g = withIds({ groundId: "front", frontId: "right" });
    const { object, size } = buildCartonModel(g, { progress: 1 });
    expect(looks(object, "front").y).toBeCloseTo(-1, 5);
    expect(looks(object, "right").z).toBeCloseTo(1, 5);
    expect(worldBox(object.getObjectByName("front")!).max.y).toBeCloseTo(-size.y / 2, 3);
    // Opening the box does not turn it: the ground panel lies the same way at every fold amount.
    const along = (progress: number) => {
      const m = buildCartonModel(g, { progress }).object;
      m.updateMatrixWorld(true);
      return new THREE.Vector3(1, 0, 0).transformDirection(m.getObjectByName("front")!.matrixWorld);
    };
    expect(along(0).distanceTo(along(1))).toBeLessThan(1e-5);
  });

  it("ignores a panel that lies on the ground, and says so", () => {
    const g = withIds({ groundId: "front", frontId: "front" });
    expect(frontTurnDeg(g)).toBeNull();
    expect(buildCartonModel(g).object.quaternion.angleTo(buildCartonModel(withIds({ groundId: "front" })).object.quaternion)).toBeCloseTo(0, 6);
    expect(frontTurnDeg(geo)).toBeNull();
    expect(Math.abs(frontTurnDeg(geo, "back")!)).toBeCloseTo(180, 4);
  });
});

describe("turnWhileFolding", () => {
  // The panel two folds away from the base along the row of walls turns over while the box folds.
  const rootId = geo.foldTree.rootId;
  const kids = (id: string) => geo.foldTree.hinges.filter((h) => h.parentId === id).map((h) => h.childId);
  const wall = (id: string) => geo.foldTree.panels.find((p) => p.id === id)!.role === "body";
  const groundId = kids(rootId).filter(wall).flatMap(kids).filter(wall)[0]!;
  const steps = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1];
  const make = (extra: object) => ({ ...geo, foldTree: { ...geo.foldTree, groundId, ...extra } });
  const pose = (g: typeof geo, progress: number) => {
    const { object } = buildCartonModel(g, { progress });
    object.updateMatrixWorld(true);
    return object.getObjectByName(groundId)!.matrixWorld.clone();
  };
  const away = (a: THREE.Matrix4, b: THREE.Matrix4) => Math.max(...a.elements.map((v, i) => Math.abs(v - b.elements[i]!)));

  it.each([{}, { frontId: kids(rootId).filter(wall)[0]! }])("off: the bottom lies still at every fold amount (%o)", (front) => {
    const off = make({ ...front, turnWhileFolding: false });
    const closed = pose(off, 1);
    for (const p of steps) expect(away(pose(off, p), closed)).toBeLessThan(1e-3);
    // The closed box is the one with the setting on.
    expect(away(closed, pose(make(front), 1))).toBeLessThan(1e-6);
  });

  it("on (or absent): the box turns while it folds, as before", () => {
    expect(away(pose(make({}), 0), pose(make({}), 1))).toBeGreaterThan(1);
    expect(away(pose(make({}), 0.3), pose(make({ turnWhileFolding: true }), 0.3))).toBe(0);
  });

  it("says how far the box is turned, and when the setting does nothing", () => {
    const off = make({ turnWhileFolding: false });
    expect(Math.abs(modelTurnDeg(off, 0))).toBeCloseTo(180, 3);
    expect(modelTurnDeg(off, 1)).toBeCloseTo(0, 3);
    expect(modelTurnDeg(make({}), 0)).toBeCloseTo(0, 6);
    expect(modelTurnDeg(make({ frontId: rootId }), 0)).toBeCloseTo(0, 6);
    expect(turnsWhileFolding(make({}))).toBe(true);
    expect(turnsWhileFolding(off)).toBe(true);
    expect(turnsWhileFolding(geo)).toBe(false);
    expect(turnsWhileFolding(make({ groundId: rootId }))).toBe(false);
  });
});

describe("buildCartonModel", () => {
  it("has one group per panel with outside, inside and edge objects", () => {
    const { object } = buildCartonModel(geo);
    const panels = object.children[0]!.children;
    expect(panels).toHaveLength(geo.foldTree.panels.length);
    for (const g of panels) expect(g.children).toHaveLength(3);
  });

  it("with a board thickness the dieline is the inside face, the board grows outward and folds are rounded", () => {
    const thin = buildCartonModel(geo, { progress: 1 });
    const thick = buildCartonModel(geo, { progress: 1, thickness: 2 });
    const ids = new Set(geo.foldTree.panels.map((p) => p.id));
    const panels = thick.object.children[0]!.children.filter((c) => ids.has(c.name));
    expect(panels).toHaveLength(geo.foldTree.panels.length);
    for (const g of panels) expect(g.children).toHaveLength(3); // outside, inside, edge walls (no dark outline with a real thickness)
    // Folds between the outer panels are rounded (folds of the stacked inner flaps are not).
    const strips = thick.object.children[0]!.children.filter((c) => c.name.startsWith("fold-"));
    expect(strips.length).toBeGreaterThan(0);
    expect(strips.length).toBeLessThanOrEqual(geo.foldTree.hinges.length);
    // The front panel keeps its inside face where it was and grows 2 mm outward.
    const front = (m: typeof thick) => worldBox(m.object.getObjectByName("front")!);
    expect(front(thick).min.z).toBeCloseTo(front(thin).min.z, 4);
    expect(front(thick).max.z - front(thick).min.z).toBeCloseTo(2, 4);
    // Folds turn about the inside face, so the closed box is exactly 2 x 2 mm larger each way: nothing pokes out or sinks in.
    const a = worldBox(thin.object).getSize(new THREE.Vector3());
    const b = worldBox(thick.object).getSize(new THREE.Vector3());
    expect(b.x - a.x).toBeCloseTo(4, 3);
    expect(b.y - a.y).toBeCloseTo(4, 3);
    expect(b.z - a.z).toBeCloseTo(4, 3);
    expect(thick.size.x - thin.size.x).toBeCloseTo(4, 6);
  });

  it("closed model is exactly width x height x depth, centred, y-up", () => {
    const { object, size } = buildCartonModel(geo, { progress: 1 });
    expect(size.x).toBeCloseTo(100, 6);
    expect(size.y).toBeCloseTo(150, 6);
    expect(size.z).toBeCloseTo(50, 6);
    const box = worldBox(object);
    const s = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    expect(s.x).toBeCloseTo(100, 4);
    expect(s.y).toBeCloseTo(150, 4);
    expect(s.z).toBeCloseTo(50, 4);
    expect(c.length()).toBeLessThan(1e-4);
  });

  it("puts the front panel on the +z face after the y-up rotation", () => {
    const { object } = buildCartonModel(geo);
    const front = object.getObjectByName("front")!;
    const box = worldBox(front);
    expect(box.min.z).toBeCloseTo(25, 4);
    expect(box.max.z).toBeCloseTo(25, 4);
  });

  it("puts the top closure on top (+y)", () => {
    const { object } = buildCartonModel(geo);
    const box = worldBox(object.getObjectByName("top-closure")!);
    expect(box.min.y).toBeCloseTo(75, 4);
    expect(box.max.y).toBeCloseTo(75, 4);
  });

  it("maps UVs from flat sheet coordinates", () => {
    const rect = { minX: 0, minY: 0, width: 400, height: 400 };
    const { object } = buildCartonModel(geo, { textureRect: rect, outsideTexture: new THREE.Texture() });
    const mesh = object.getObjectByName("front")!.children[0] as THREE.Mesh;
    const pos = mesh.geometry.getAttribute("position");
    const uv = mesh.geometry.getAttribute("uv");
    for (let i = 0; i < pos.count; i++) {
      expect(uv.getX(i)).toBeCloseTo(pos.getX(i) / 400, 6);
      expect(uv.getY(i)).toBeCloseTo(1 - pos.getY(i) / 400, 6);
    }
  });

  it("gives the surface to the printed side, the inside and the rounded folds", () => {
    const rect = { minX: 0, minY: 0, width: 400, height: 400 };
    const relief = new THREE.Texture();
    const { object } = buildCartonModel(geo, { progress: 1, thickness: 1, textureRect: rect, outsideColor: 0xc6a47c, surface: { roughness: 0.4, insideRoughness: 0.8, gloss: 0.5, relief, reliefScale: 2 } });
    const mat = (o: THREE.Object3D) => (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial;
    const [outside, inside] = object.getObjectByName("front")!.children;
    const fold = object.children[0]!.children.find((c) => c.name.startsWith("fold-"))!;
    for (const m of [mat(outside!), mat(fold)]) {
      expect(m).toMatchObject({ roughness: 0.4, clearcoat: 0.5, bumpMap: relief, bumpScale: 2 });
      expect(m.color.getHex()).toBe(0xc6a47c);
    }
    expect(mat(inside!)).toMatchObject({ roughness: 0.8, bumpMap: relief });
  });

  it("without a surface it is plain matt paper, and a relief needs a texture rect", () => {
    const first = (o: ReturnType<typeof buildCartonModel>) => (o.object.getObjectByName("front")!.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(first(buildCartonModel(geo))).toMatchObject({ roughness: 0.75, bumpMap: null });
    expect(first(buildCartonModel(geo, { surface: { relief: new THREE.Texture() } })).bumpMap).toBeNull();
  });

  it("requires a texture rect when a texture is given", () => {
    expect(() => buildCartonModel(geo, { outsideTexture: new THREE.Texture() })).toThrow(/textureRect/);
  });

  it("flat model (progress 0) spans the whole sheet", () => {
    const { object } = buildCartonModel(geo, { progress: 0, layerGap: 0 });
    const s = worldBox(object).getSize(new THREE.Vector3());
    expect(s.x).toBeCloseTo(315, 4);
    expect(s.y).toBeCloseTo(300, 4);
    expect(s.z).toBeCloseTo(0, 4);
  });
});

describe("buildCartonModel with an imported dieline folded in stages", () => {
  const closed = (...xy: number[]) => ({ pts: xy, closed: true });
  const line = (...xy: number[]) => ({ pts: xy, closed: false });
  // Cube net of six 50 mm squares.
  const flat: FlatDieline = {
    cut: [closed(50, 0, 100, 0, 100, 50, 150, 50, 150, 100, 100, 100, 100, 200, 50, 200, 50, 100, 0, 100, 0, 50, 50, 50)],
    crease: [line(50, 50, 100, 50), line(50, 100, 100, 100), line(50, 150, 100, 150), line(50, 50, 50, 100), line(100, 50, 100, 100)],
    bleed: [],
    guide: [],
  };
  const detected = detectFoldSetup(flat).setup;
  const setup = { ...detected, hinges: detected.hinges.map((h) => ({ ...h, order: h.parentId === detected.rootId ? 1 : 2 })) };
  const cube = createImportedGenerator("cube", flat, setup).generate({});

  it("closes to a 50 mm cube", () => {
    const { size } = buildCartonModel(cube, { progress: 1, layerGap: 0 });
    for (const d of [size.x, size.y, size.z]) expect(d).toBeCloseTo(50, 6);
  });

  it("animates the second step only after the first is done", () => {
    const mid = buildCartonModel(cube, { progress: 0.5, layerGap: 0 });
    const matrixOf = (id: string) => mid.object.getObjectByName(id)!.matrix.elements;
    for (const h of cube.foldTree.hinges.filter((x) => x.foldOrder === 2)) {
      const parent = matrixOf(h.parentId);
      matrixOf(h.childId).forEach((v, i) => expect(v).toBeCloseTo(parent[i]!, 6));
    }
    const done = buildCartonModel(cube, { progress: 0.5, layerGap: 0, hingeProgress: Object.fromEntries(cube.foldTree.hinges.map((h) => [h.id, 0.5])) });
    expect(done.object.getObjectByName(cube.foldTree.hinges[0]!.childId)!.matrix.elements).not.toEqual(
      mid.object.getObjectByName(cube.foldTree.hinges[0]!.childId)!.matrix.elements,
    );
  });
});

describe("a box with a lid (extra part)", () => {
  const closed = (...xy: number[]) => ({ pts: xy, closed: true });
  const line = (...xy: number[]) => ({ pts: xy, closed: false });
  const cross = (ox: number, c: number, w: number) => {
    const x0 = ox, x1 = ox + w, x2 = ox + w + c, x3 = ox + 2 * w + c;
    const y0 = 0, y1 = w, y2 = w + c, y3 = 2 * w + c;
    return {
      cut: closed(x1, y0, x2, y0, x2, y1, x3, y1, x3, y2, x2, y2, x2, y3, x1, y3, x1, y2, x0, y2, x0, y1, x1, y1),
      crease: [line(x1, y1, x2, y1), line(x2, y1, x2, y2), line(x2, y2, x1, y2), line(x1, y2, x1, y1)],
    };
  };
  const a = cross(0, 100, 40);
  const b = cross(230, 104, 20);
  const flat: FlatDieline = { cut: [a.cut, b.cut], crease: [...a.crease, ...b.crease], bleed: [], guide: [] };
  const setup = detectFoldSetup(flat).setup;
  const make = (mode: "closed" | "open" | "beside") =>
    buildCartonModel(createImportedGenerator("t", flat, { ...setup, parts: setup.parts!.map((p) => ({ ...p, placement: { mode } })) }).generate({}));

  it("stands on its base: y is the height, 40 deep box + 20 deep lid", () => {
    const m = make("closed");
    expect(m.size.y).toBeCloseTo(60, 4);
    expect(m.size.x).toBeCloseTo(104, 4);
    const box = worldBox(m.object).getSize(new THREE.Vector3());
    expect(box.y).toBeCloseTo(60, 3);
    expect(box.x).toBeCloseTo(104, 3);
    expect(box.z).toBeCloseTo(104, 3);
  });

  it("a lid beside the box is as tall as the box only", () => {
    expect(make("beside").size.y).toBeCloseTo(40, 4);
  });

  it("names the panel that lies on the floor: the ground panel, else the main base; none for an upright sheet", () => {
    const partRoot = setup.parts![0]!.rootId;
    expect(make("closed").base).toEqual({ panelId: setup.rootId, under: expect.closeTo(0, 6) });
    const g = createImportedGenerator("t", flat, { ...setup, parts: setup.parts!.map((p) => ({ ...p, placement: { mode: "closed" as const } })) }).generate({});
    const onPart = { ...g, foldTree: { ...g.foldTree, groundId: partRoot } };
    expect(buildCartonModel(onPart).base).toEqual({ panelId: partRoot, under: expect.closeTo(0, 6) });
    expect(buildCartonModel(geo).base).toBeNull();
    // Whatever moves, that panel stays the lowest one, in the same place.
    const places = [0.8, 0.85, 0.9, 0.95, 1].map((progress) => {
      const { object } = buildCartonModel(onPart, { progress });
      const ground = worldBox(object.getObjectByName(partRoot)!);
      expect(worldBox(object).min.y).toBeCloseTo(ground.min.y, 4);
      return ground.getCenter(new THREE.Vector3());
    });
    for (const c of places) expect(c.distanceTo(places[0]!)).toBeLessThan(1e-3);
  });

  it("says how far a box reaches under its base when panels fold down past it", () => {
    const g = { ...geo, foldTree: { ...geo.foldTree, groundId: geo.foldTree.rootId } };
    const down = { ...g, foldTree: { ...g.foldTree, hinges: g.foldTree.hinges.map((h) => (h.parentId === g.foldTree.rootId ? { ...h, foldAngleDeg: -h.foldAngleDeg } : h)) } };
    expect(buildCartonModel(g).base!.under).toBeCloseTo(0, 6);
    expect(buildCartonModel(down).base!.under).toBeGreaterThan(40);
  });

  it("an open lid is raised above the closed one", () => {
    expect(worldBox(make("open").object).max.y).toBeGreaterThan(worldBox(make("closed").object).max.y + 1);
  });
});


describe("window holes", () => {
  const surface = (mesh: THREE.Mesh): number => {
    const g = mesh.geometry;
    const pos = g.getAttribute("position");
    const idx = g.getIndex();
    const tri = idx ? idx.count / 3 : pos.count / 3;
    let sum = 0;
    for (let t = 0; t < tri; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => {
        const i = idx ? idx.getX(t * 3 + k) : t * 3 + k;
        return new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
      });
      sum += new THREE.Vector3().crossVectors(b!.clone().sub(a!), c!.clone().sub(a!)).length() / 2;
    }
    return sum;
  };

  it("a window is a real hole: the panel's face loses exactly the window's area, and its edge gets walls", () => {
    const base = generateDieline("tuck-end-carton", { width: 100, depth: 50, height: 150 });
    const body = [...base.foldTree.panels].filter((p) => p.role === "body").sort((a, b) => area(flattenOutline({ points: b.polygon })) - area(flattenOutline({ points: a.polygon })))[0]!;
    const pts = flattenOutline({ points: body.polygon, ...(body.bulges ? { bulges: body.bulges } : {}) });
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    const r = applyWindows(base, [{ id: "w", shape: "rectangle", cx, cy, width: 20, height: 30, rotation: 0 }]);
    expect(r.applied).toEqual(["w"]);
    const face = (geo: typeof base) => buildCartonModel(geo, { progress: 1 }).object.getObjectByName(body.id)!.children[0] as THREE.Mesh;
    expect(surface(face(base)) - surface(face(r.geo))).toBeCloseTo(600, 3);
    const walls = (geo: typeof base, thickness: number) => buildCartonModel(geo, { progress: 1, thickness }).object.getObjectByName(body.id)!.children.length;
    expect(walls(r.geo, 2)).toBe(walls(base, 2));
    const wallMesh = (geo: typeof base) => buildCartonModel(geo, { progress: 1, thickness: 2 }).object.getObjectByName(body.id)!.children[2] as THREE.Mesh;
    // 4 more straight edges around the hole.
    expect(wallMesh(r.geo).geometry.getAttribute("position").count - wallMesh(base).geometry.getAttribute("position").count).toBe(4 * 4);
  });
});

describe("panels that close on top of each other", () => {
  // A square base with a flap folded flat over it from each side: the right one first (step 1), the left one after it (step 2).
  // A wall stands up from the base so the closed shape has some depth (the layers move toward its centre).
  const sq = (x0: number, x1: number) => [{ x: x0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: 100 }, { x: x0, y: 100 }];
  const panel = (id: string, x0: number, x1: number) => ({ id, role: "body" as const, label: id, polygon: sq(x0, x1), printable: true });
  const stack = {
    ...geo,
    foldTree: {
      rootId: "base",
      panels: [panel("base", 0, 100), panel("right", 100, 200), panel("left", -100, 0), { id: "wall", role: "body" as const, label: "wall", polygon: [{ x: 0, y: -100 }, { x: 100, y: -100 }, { x: 100, y: 0 }, { x: 0, y: 0 }], printable: true }],
      hinges: [
        { id: "h1", parentId: "base", childId: "right", a: { x: 100, y: 0 }, b: { x: 100, y: 100 }, foldAngleDeg: 180, foldOrder: 1 },
        { id: "h3", parentId: "base", childId: "wall", a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, foldAngleDeg: 90, foldOrder: 3 },
        { id: "h2", parentId: "base", childId: "left", a: { x: 0, y: 0 }, b: { x: 0, y: 100 }, foldAngleDeg: 180, foldOrder: 2 },
      ],
    },
  };
  const level = (id: string, gap: number) => {
    const { object } = buildCartonModel(stack, { progress: 1, layerGap: gap });
    const e = object.getObjectByName(id)!.matrix.elements;
    return e[14]!; // z of the panel's origin
  };

  it("without any gap they share one plane", () => {
    expect(level("base", 0)).toBeCloseTo(level("right", 0), 6);
    expect(level("base", 0)).toBeCloseTo(level("left", 0), 6);
  });

  it("also stacks flaps that all share one role layer (all tuck) by fold step", () => {
    const tucks = { ...stack, foldTree: { ...stack.foldTree, panels: stack.foldTree.panels.map((p) => (p.id === "wall" ? p : { ...p, role: "tuck" as const })) } };
    const z = (id: string) => buildCartonModel(tucks, { progress: 1, layerGap: 0.3 }).object.getObjectByName(id)!.matrix.elements[14]!;
    expect(Math.abs(z("left") - z("right"))).toBeCloseTo(0.3, 6);
    expect(Math.abs(z("right") - z("base"))).toBeCloseTo(0.3, 6);
  });

  it("puts a panel folded flat back over the base on top of what was there before it", () => {
    // The wall stands up from the base (its middle tells which way the inside is), so the flaps come over the base on that side.
    const { object } = buildCartonModel(stack, { progress: 1, layerGap: 0.3 });
    const up = Math.sign(new THREE.Vector3(50, -50, 0).applyMatrix4(object.getObjectByName("wall")!.matrix).z - level("base", 0.3));
    const [b, r, l] = [level("base", 0.3), level("right", 0.3), level("left", 0.3)];
    expect((r - b) * up).toBeCloseTo(0.3, 6);
    expect((l - r) * up).toBeCloseTo(0.3, 6);
  });
});

describe("a double wall", () => {
  // A tray: the right wall folds over its rim (180 degrees) into the box and ends in a flange on the base. A side flap of the back
  // wall lies against the right wall before that, so it ends up between the two halves.
  const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const panel = (id: string, role: "body" | "tuck" | "closure", polygon: { x: number; y: number }[]) => ({ id, role, label: id, polygon, printable: true });
  const tray = (order: { flap: number; wall: number; lining: number }) => ({
    ...geo,
    foldTree: {
      rootId: "base",
      panels: [
        panel("base", "body", box(0, 0, 100, 100)),
        panel("back", "body", box(0, -30, 100, 0)),
        panel("flap", "tuck", box(100, -30, 125, 0)),
        panel("wall", "body", box(100, 0, 130, 100)),
        panel("lining", "closure", box(130, 0, 159.5, 100)),
        panel("flange", "closure", box(159.5, 0, 169, 100)),
      ],
      hinges: [
        { id: "h1", parentId: "base", childId: "back", a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, foldAngleDeg: 90, foldOrder: 1 },
        { id: "h2", parentId: "back", childId: "flap", a: { x: 100, y: -30 }, b: { x: 100, y: 0 }, foldAngleDeg: 90, foldOrder: order.flap },
        { id: "h3", parentId: "base", childId: "wall", a: { x: 100, y: 0 }, b: { x: 100, y: 100 }, foldAngleDeg: 90, foldOrder: order.wall },
        { id: "h4", parentId: "wall", childId: "lining", a: { x: 130, y: 0 }, b: { x: 130, y: 100 }, foldAngleDeg: 180, foldOrder: order.lining },
        { id: "h5", parentId: "lining", childId: "flange", a: { x: 159.5, y: 0 }, b: { x: 159.5, y: 100 }, foldAngleDeg: -90, foldOrder: order.lining },
      ],
    },
  });
  const T = 0.5;
  /** Where a panel's board is across the wall, as distances into the box: [printed face, inside face]. */
  const across = (g: ReturnType<typeof tray>, id: string) => {
    const { object } = buildCartonModel(g, { progress: 1, thickness: T });
    const at = (name: string, z: number) => {
      const c = g.foldTree.panels.find((p) => p.id === name)!.polygon[0]!;
      return new THREE.Vector3(c.x, c.y, z).applyMatrix4(object.getObjectByName(name)!.matrix).x;
    };
    return [100 - at(id, -T), 100 - at(id, 0)] as const;
  };

  it("shows its print outside and, on the inner half, inside the box", () => {
    const g = tray({ flap: 1, wall: 2, lining: 3 });
    const [wallPrint, wallInside] = across(g, "wall");
    const [liningPrint, liningInside] = across(g, "lining");
    expect(wallPrint).toBeCloseTo(-T, 6); // the wall is not moved: it is the outer skin
    expect(wallInside).toBeCloseTo(0, 6);
    expect(liningInside).toBeGreaterThan(wallInside);
    expect(liningPrint).toBeCloseTo(liningInside + T, 6);
  });

  it("holds the side flap between its halves, whichever of the flap and the wall stands first", () => {
    for (const g of [tray({ flap: 1, wall: 2, lining: 3 }), tray({ flap: 2, wall: 1, lining: 3 })]) {
      const flap = across(g, "flap");
      expect(Math.min(...flap)).toBeGreaterThan(across(g, "wall")[1]);
      expect(Math.max(...flap)).toBeLessThan(across(g, "lining")[1]);
    }
  });

  it("a side flap that comes after the inner half goes over it", () => {
    const g = tray({ flap: 4, wall: 2, lining: 3 });
    expect(Math.min(...across(g, "flap"))).toBeGreaterThan(across(g, "lining")[0]);
  });

  it("keeps the flange on the base, print up", () => {
    const { object } = buildCartonModel(tray({ flap: 1, wall: 2, lining: 3 }), { progress: 1, thickness: T });
    const z = (name: string, x: number, at: number) => new THREE.Vector3(x, 50, at).applyMatrix4(object.getObjectByName(name)!.matrix).z;
    const up = Math.sign(z("wall", 130, 0) - z("base", 50, 0));
    expect((z("flange", 165, 0) - z("base", 50, 0)) * up).toBeGreaterThan(0);
    expect((z("flange", 165, -T) - z("flange", 165, 0)) * up).toBeCloseTo(T, 6);
  });
});

describe("onlyHinges", () => {
  const rootId = geo.foldTree.rootId;
  const wall = geo.foldTree.hinges.find((h) => h.parentId === rootId && geo.foldTree.panels.find((p) => p.id === h.childId)!.role === "body")!;
  const g = { ...geo, foldTree: { ...geo.foldTree, groundId: rootId, frontId: wall.childId } };

  it("keeps the box standing, turned and sized as the whole closed box", () => {
    const whole = buildCartonModel(g);
    const part = buildCartonModel(g, { progress: 1, onlyHinges: [wall.id] });
    expect(part.size.distanceTo(whole.size)).toBe(0);
    expect(part.object.quaternion.angleTo(whole.object.quaternion)).toBeCloseTo(0, 6);
  });

  it("lays the sheet flat on the floor when no hinge is listed", () => {
    // Flat all over: no flap is moved to its layer yet, whether the sheet is held flat or simply not folded.
    for (const opts of [{ progress: 1, onlyHinges: [] }, { progress: 0 }]) {
      const { object } = buildCartonModel(g, { ...opts, thickness: 2 });
      object.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(object);
      expect(box.max.y - box.min.y).toBeCloseTo(2, 3);
    }
  });
});

describe("a panel that folds more than once", () => {
  const rootId = geo.foldTree.rootId;
  const tuck = geo.foldTree.panels.find((p) => p.role === "tuck")!;
  const line = geo.foldTree.hinges.find((h) => h.childId === tuck.id)!;
  /** Every line folds in step 2, `line` in step 1 to `first` and in step 3 to where it is in the closed box. */
  const again = (first: number, last = line.foldAngleDeg) => ({
    ...geo,
    foldTree: { ...geo.foldTree, groundId: rootId, hinges: geo.foldTree.hinges.map((h) => (h.id === line.id ? { ...h, foldAngleDeg: last, foldOrder: 3, earlier: [{ order: 1, angleDeg: first }] } : { ...h, foldOrder: 2 })) },
  });
  const once = { ...geo, foldTree: { ...geo.foldTree, groundId: rootId } };
  const middle = (o: THREE.Object3D, name: string) => worldBox(o.getObjectByName(name)!).getCenter(new THREE.Vector3());

  it("closes to the same box as when it folds once", () => {
    const a = buildCartonModel(again(-90), { progress: 1, thickness: 1 }).object;
    const b = buildCartonModel(once, { progress: 1, thickness: 1 }).object;
    for (const p of geo.foldTree.panels) expect(middle(a, p.id).distanceTo(middle(b, p.id))).toBeLessThan(1e-6);
  });

  it("is on the other side of the sheet after the first step", () => {
    const up = middle(buildCartonModel(again(90), { progress: 1 / 3 }).object, tuck.id).y;
    const down = middle(buildCartonModel(again(-90), { progress: 1 / 3 }).object, tuck.id).y;
    const flat = middle(buildCartonModel(again(90), { progress: 0 }).object, tuck.id).y;
    expect(up).toBeGreaterThan(flat + 1);
    expect(down).toBeLessThan(flat - 1);
  });

  it("rounds a full fold on the side it is folded to now, not on that of the closed box", () => {
    // A lid (outer skin, so it is not moved to a layer) folded right back, inward in the closed box.
    const lid = geo.foldTree.hinges.find((h) => geo.foldTree.panels.find((p) => p.id === h.childId)!.role === "closure")!;
    const rim = (hinge: object, progress: number) => {
      const g = { ...geo, foldTree: { ...geo.foldTree, hinges: geo.foldTree.hinges.map((h) => (h.id === lid.id ? { ...h, ...hinge } : { ...h, foldOrder: 2 })) } };
      const mesh = buildCartonModel(g, { progress, thickness: 2 }).object.getObjectByName(`fold-${lid.id}`) as THREE.Mesh;
      return Array.from(mesh.geometry.getAttribute("position").array);
    };
    const now = rim({ foldAngleDeg: 90, foldOrder: 3, earlier: [{ order: 1, angleDeg: -180 }] }, 1 / 3);
    const outOnce = rim({ foldAngleDeg: -180, foldOrder: 1 }, 1 / 2);
    const inOnce = rim({ foldAngleDeg: 180, foldOrder: 1 }, 1 / 2);
    now.forEach((v, i) => expect(v).toBeCloseTo(outOnce[i]!, 4));
    expect(now.some((v, i) => Math.abs(v - inOnce[i]!) > 1)).toBe(true);
  });
});

describe("hard board wrapped in paper", () => {
  const T = 2;
  /** A floor of 100 x 60 with one wall that reaches around the corners of the floor by the thickness of the board. */
  const flat: DielineGeometry = {
    ...geo,
    foldTree: {
      rootId: "floor",
      panels: [
        { id: "floor", role: "body", label: "", printable: true, polygon: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }] },
        { id: "wall", role: "body", label: "", printable: true, polygon: [{ x: -T, y: 60 }, { x: 100 + T, y: 60 }, { x: 100 + T, y: 90 }, { x: -T, y: 90 }] },
      ],
      hinges: [{ id: "f", parentId: "floor", childId: "wall", a: { x: 0, y: 60 }, b: { x: 100, y: 60 }, foldAngleDeg: 90, foldOrder: 1 }],
    },
  };
  const foldOf = (wrappedEdges: boolean) => {
    const mesh = buildCartonModel(flat, { progress: 1, thickness: T, wrappedEdges }).object.getObjectByName("fold-f") as THREE.Mesh;
    mesh.geometry.computeBoundingBox();
    const [pos, normal] = [mesh.geometry.getAttribute("position"), mesh.geometry.getAttribute("normal")];
    const at = Array.from({ length: pos.count }, (_, i) => ({ p: new THREE.Vector3().fromBufferAttribute(pos, i), n: new THREE.Vector3().fromBufferAttribute(normal, i) }));
    return { box: mesh.geometry.boundingBox!, at };
  };

  it("folds to a sharp corner instead of a round one", () => {
    /** How close the fold comes to the corner where both outsides would meet. */
    const gap = (wrapped: boolean) => Math.min(...foldOf(wrapped).at.map(({ p }) => Math.hypot(p.y - (60 + T), p.z + T)));
    expect(gap(true)).toBeLessThan(0.2);
    expect(gap(false)).toBeGreaterThan(0.8);
  });

  it("is flat up to the corner: the sides look straight down and straight out", () => {
    const strip = foldOf(true).at.slice(0, -2 * (foldOf(true).at.length / 4 + 0)); // without the ends
    const down = strip.filter(({ p }) => Math.abs(p.z + T) < 1e-6 && p.y < 61);
    expect(down.length).toBeGreaterThan(0);
    for (const { n } of down) expect(Math.abs(n.z)).toBeCloseTo(1, 5);
  });

  it("closes the corners of the floor when the wall reaches around them", () => {
    expect([foldOf(true).box.min.x, foldOf(true).box.max.x]).toEqual([-T, 100 + T]);
    expect([foldOf(false).box.min.x, foldOf(false).box.max.x]).toEqual([0, 100]);
  });
});

describe("hard board cut at a slant", () => {
  const T = 2;
  /** A floor of 100 x 60 with one wall, drawn by the outside of the box. */
  const made = (progress: number, slanted = true) => {
    const flat: DielineGeometry = {
      ...geo,
      foldTree: {
        rootId: "floor",
        panels: [
          { id: "floor", role: "body", label: "", printable: true, polygon: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }], ...(slanted ? { inset: [0, 0, T, 0] } : {}) },
          { id: "wall", role: "body", label: "", printable: true, polygon: [{ x: 0, y: 60 }, { x: 100, y: 60 }, { x: 100, y: 90 }, { x: 0, y: 90 }], ...(slanted ? { inset: [T, 0, 0, 0] } : {}) },
        ],
        hinges: [{ id: "f", parentId: "floor", childId: "wall", a: { x: 0, y: 60 }, b: { x: 100, y: 60 }, foldAngleDeg: 90, foldOrder: 1, ...(slanted ? { depth: T } : {}) }],
      },
    };
    return buildCartonModel(flat, { progress, thickness: T, wrappedEdges: true }).object;
  };
  const meshes = (o: THREE.Object3D) => { const all: THREE.Mesh[] = []; o.traverse((m) => { if (m instanceof THREE.Mesh) all.push(m); }); return all; };
  const sizeOf = (o: THREE.Object3D) => { const s = worldBox(o).getSize(new THREE.Vector3()); return [s.x, s.y, s.z].map((v) => Math.round(v * 100) / 100).sort((a, b) => a - b); };

  it("has no strip around the fold: the boards themselves meet in the corner", () => {
    expect(made(1).getObjectByName("fold-f")).toBeUndefined();
    expect(made(1, false).getObjectByName("fold-f")).toBeDefined();
  });

  it("closes to the size of the drawing, and is larger by the boards without slants", () => {
    expect(sizeOf(made(1))).toEqual([30, 60, 100]);
    expect(sizeOf(made(1, false))).toEqual([32, 62, 100]);
  });

  it("has an open groove between the boards while it is flat", () => {
    /** Every surface at the level of the inside faces, on both sides of the fold. */
    const ys = meshes(made(0)).flatMap((m) => {
      const pos = m.geometry.getAttribute("position");
      const out: number[] = [];
      for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getZ(i) + m.position.z) < 1e-6) out.push(pos.getY(i));
      return out;
    });
    expect(ys.filter((y) => y > 58.01 && y < 61.99)).toEqual([]);
    expect(ys.filter((y) => Math.abs(y - 58) < 0.01).length).toBeGreaterThan(0);
    expect(ys.filter((y) => Math.abs(y - 62) < 0.01).length).toBeGreaterThan(0);
  });
});
