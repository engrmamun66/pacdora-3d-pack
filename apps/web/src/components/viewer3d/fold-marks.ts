import * as THREE from "three";
import type { DielineGeometry } from "@packaging/dieline-engine";
import type { TextureRect } from "@packaging/model3d";
import { dashPeriod, foldMarks, isDarkBoard, MARK, markOpacity } from "@/lib/fold-marks";

/** How wide a fold line is on the screen (px), and at most on the board (mm), so it stays thin when the box is far away. */
const WIDTH_PX = 1;
const MAX_MM = 4;
/** A dash and the gap after it on the screen (px, about), and how much of it is the dash. */
const DASH_PX = 9;
const DASH_SHARE = 0.55;
/** How far (mm) the lines lie off the board, so they do not flicker against it. */
const LIFT = 0.06;

/**
 * A line that lies on the board and is always as wide on the screen. Each point is moved to its side (`side`, in the plane of the
 * panel) by as much as makes WIDTH_PX there: a ribbon on the board, so it keeps its place in depth also when seen at a low angle.
 */
const VERTEX = /* glsl */ `
attribute vec3 side;
attribute float white;
attribute float along;
uniform vec2 uHalf;
uniform float uHalfWidth;
uniform vec4 uRect;
varying float vWhite;
varying float vAlong;
varying vec2 vSheet;
varying float vInside;
void main() {
  mat4 toScreen = projectionMatrix * modelViewMatrix;
  vec4 at = toScreen * vec4(position, 1.0);
  vec4 beside = toScreen * vec4(position + side, 1.0);
  float pxPerMm = length((beside.xy / beside.w - at.xy / at.w) * uHalf);
  float mm = min(uHalfWidth / max(pxPerMm, 0.0001), ${(MAX_MM / 2).toFixed(1)});
  vWhite = white;
  vAlong = along;
  vSheet = vec2((position.x - uRect.x) / uRect.z, 1.0 - (position.y - uRect.y) / uRect.w);
  vInside = step(0.0, position.z);
  gl_Position = toScreen * vec4(position + side * mm, 1.0);
}`;
const FRAGMENT = /* glsl */ `
uniform float uOpacity;
uniform float uPeriod;
uniform sampler2D uOutside;
uniform sampler2D uInside;
uniform vec2 uPictures;
varying float vWhite;
varying float vAlong;
varying vec2 vSheet;
varying float vInside;
void main() {
  // On artwork the colour that is printed there decides (a blurred one, without its fine grain).
  vec4 outside = texture2D(uOutside, vSheet, 3.0);
  vec4 inside = texture2D(uInside, vSheet, 3.0);
  vec3 print = sRGBTransferOETF(vInside > 0.5 ? inside : outside).rgb;
  float dark = 1.0 - step(${MARK.dark}, dot(print, vec3(0.299, 0.587, 0.114)));
  float white = (vInside > 0.5 ? uPictures.y : uPictures.x) > 0.5 ? dark : vWhite;
  // Counted from the middle of the line, where there is always a dash: a short fold shows too, and both ends look alike.
  float at = abs(fract(vAlong / uPeriod + 0.5) - 0.5);
  float soft = max(fwidth(vAlong) / uPeriod, 0.0001);
  float dash = 1.0 - smoothstep(-0.5, 0.5, (at - ${(DASH_SHARE / 2).toFixed(4)}) / soft);
  // Black or white over what is drawn there already, so the line is right in light and in shade.
  gl_FragColor = vec4(vec3(white), mix(${MARK.toBlack}, ${MARK.toWhite}, white) * uOpacity * dash);
}`;

/**
 * The fold lines of a box as fine dashed lines, on both sides of the board. On a flat sheet all panels take the light alike and look like one plate;
 * these lines show where it folds. They fade while a fold closes. They are not part of the model (nor of its shadow or its file):
 * add `object` to the scene, call `wear` when the artwork changes and `follow` whenever the box was built or moved.
 */
export class FoldMarks {
  readonly object = new THREE.Group();
  /** Per fold: its lines and look, shared by a mesh for each copy of the box. */
  private readonly marks: { geometry: THREE.BufferGeometry; material: THREE.ShaderMaterial; meshes: THREE.Mesh[]; parentId: string; childId: string }[] = [];
  private readonly uOutside = { value: null as THREE.Texture | null };
  private readonly uInside = { value: null as THREE.Texture | null };
  /** Whether there is artwork outside and inside; without it the colour of the board decides how the lines look. */
  private readonly uPictures = { value: new THREE.Vector2() };
  private readonly uRect = { value: new THREE.Vector4(0, 0, 1, 1) };
  private readonly uHalf = { value: new THREE.Vector2(1, 1) };
  private readonly uHalfWidth = { value: WIDTH_PX / 2 };
  private readonly uPeriod = { value: 8 };

  constructor(geo: DielineGeometry, board: number, outsideColor: string, insideColor: string) {
    const [outside, inside] = [outsideColor, insideColor].map((c) => (isDarkBoard(c) ? 1 : 0));
    const { uHalf, uHalfWidth, uPeriod, uOutside, uInside, uPictures, uRect } = this;
    for (const mark of foldMarks(geo.foldTree)) {
      const pos: number[] = [];
      const side: number[] = [];
      const white: number[] = [];
      const along: number[] = [];
      const idx: number[] = [];
      for (const [x1, y1, x2, y2] of mark.lines) {
        const length = Math.hypot(x2 - x1, y2 - y1);
        const [nx, ny] = [-(y2 - y1) / length, (x2 - x1) / length];
        // The dieline is the inside face; the printed face lies one board thickness under it. Each line is seen from its own side only.
        for (const [z, w, up] of [[LIFT, inside!, true], [-board - LIFT, outside!, false]] as const) {
          const o = pos.length / 3;
          for (const [x, y] of [[x1, y1], [x2, y2]] as const) for (const s of [1, -1]) {
            pos.push(x, y, z);
            side.push(nx * s, ny * s, 0);
            white.push(w);
            along.push(x === x1 && y === y1 ? -length / 2 : length / 2);
          }
          idx.push(...(up ? [o, o + 1, o + 2, o + 1, o + 3, o + 2] : [o, o + 2, o + 1, o + 1, o + 2, o + 3]));
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("side", new THREE.Float32BufferAttribute(side, 3));
      g.setAttribute("white", new THREE.Float32BufferAttribute(white, 1));
      g.setAttribute("along", new THREE.Float32BufferAttribute(along, 1));
      g.setIndex(idx);
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: { uHalf, uHalfWidth, uPeriod, uOutside, uInside, uPictures, uRect, uOpacity: { value: 1 } },
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      this.marks.push({ geometry: g, material: mat, meshes: [], parentId: mark.parentId, childId: mark.childId });
    }
  }

  /** The artwork on the box (null = plain board), over this part of the flat sheet (mm). */
  wear(outside: THREE.Texture | null, inside: THREE.Texture | null, rect: TextureRect): void {
    this.uOutside.value = outside;
    this.uInside.value = inside;
    this.uPictures.value.set(outside ? 1 : 0, inside ? 1 : 0);
    this.uRect.value.set(rect.minX, rect.minY, rect.width, rect.height);
  }

  /** Put the lines on the panels where the box and its copies have them now, as clear as the fold is open. */
  follow(boxes: readonly THREE.Object3D[]): void {
    const panels = boxes.map((box) => {
      box.updateMatrixWorld(true);
      const found = new Map<string, THREE.Object3D>();
      box.traverse((o) => {
        if (o.name && !found.has(o.name)) found.set(o.name, o);
      });
      return found;
    });
    const [up, other] = [new THREE.Vector3(), new THREE.Vector3()];
    for (const mark of this.marks) {
      // The box folds like its copies do, so one of them tells the angle.
      const [parent, child] = [panels[0]?.get(mark.parentId), panels[0]?.get(mark.childId)];
      const angle = parent && child ? up.set(0, 0, 1).transformDirection(parent.matrix).angleTo(other.set(0, 0, 1).transformDirection(child.matrix)) : Math.PI;
      const opacity = markOpacity(THREE.MathUtils.radToDeg(angle));
      mark.material.uniforms.uOpacity!.value = opacity;
      while (mark.meshes.length < boxes.length) mark.meshes.push(this.add(mark.geometry, mark.material));
      mark.meshes.forEach((mesh, i) => {
        const at = panels[i]?.get(mark.parentId);
        mesh.visible = at !== undefined && opacity > 0.01;
        if (!mesh.visible) return;
        mesh.matrix.copy(at!.matrixWorld);
        mesh.matrixWorldNeedsUpdate = true;
      });
    }
  }

  private add(geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 4; // under the blink of a chosen panel
    mesh.raycast = () => {};
    mesh.onBeforeRender = (renderer, _scene, camera) => {
      renderer.getDrawingBufferSize(this.uHalf.value).multiplyScalar(0.5);
      // One pixel at the middle of the scene, where the box is: the same dashes on the whole box.
      const mmPerPx = (camera.position.length() * renderer.getPixelRatio()) / (camera.projectionMatrix.elements[5]! * this.uHalf.value.y);
      this.uPeriod.value = dashPeriod(DASH_PX, mmPerPx);
      this.uHalfWidth.value = (WIDTH_PX / 2) * renderer.getPixelRatio();
    };
    this.object.add(mesh);
    return mesh;
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const { geometry, material } of this.marks) {
      geometry.dispose();
      material.dispose();
    }
  }
}
