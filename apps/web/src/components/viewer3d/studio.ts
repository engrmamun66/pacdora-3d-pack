import * as THREE from "three";
import { backdropColors, DEFAULT_SCENE_BACKDROPS, type SceneTheme } from "@/lib/scene-backdrop";

/**
 * The photo studio the box stands in: a backdrop (grey unless an admin chose other colours), soft boxes that reflect on coated paper, a ring of weak lights
 * that darkens the corners the light cannot reach, and a soft shadow where the box touches the floor.
 */

/** The backdrop behind the box: the colours the admin chose for this theme (Settings > 3D view), read from the CSS variables around `el`. */
export function studioBackdrop(el: Element, theme: SceneTheme): THREE.CanvasTexture {
  const css = getComputedStyle(el);
  const [top, bottom] = backdropColors(DEFAULT_SCENE_BACKDROPS[theme]);
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 512;
  const c = canvas.getContext("2d")!;
  const g = c.createLinearGradient(0, 0, 0, canvas.height);
  g.addColorStop(0, css.getPropertyValue(`--scene-${theme}-top`).trim() || top);
  g.addColorStop(1, css.getPropertyValue(`--scene-${theme}-bottom`).trim() || bottom);
  c.fillStyle = g;
  c.fillRect(0, 0, canvas.width, canvas.height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Neutral grey room with a large soft box overhead, one at the front left and a narrow one at the right: the light on every face, and what glossy paper reflects. `overhead` = how strong the box overhead is. */
export function studioEnvironment(renderer: THREE.WebGLRenderer, overhead: number): THREE.WebGLRenderTarget {
  const room = new THREE.Scene();
  const made: (THREE.BufferGeometry | THREE.Material)[] = [];
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    made.push(geometry, material);
    const m = new THREE.Mesh(geometry, material);
    room.add(m);
    return m;
  };
  const dome = new THREE.SphereGeometry(50, 32, 24);
  const at = dome.getAttribute("position");
  const colors = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) {
    const up = at.getY(i) / 50; // -1 floor, 1 ceiling
    colors.fill(up < 0 ? 0.42 + 0.2 * (1 + up) : 0.62 + 0.25 * up, i * 3, i * 3 + 3);
  }
  dome.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  add(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }));
  const softBox = (w: number, h: number, power: number, x: number, y: number, z: number) => {
    const m = add(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
  };
  softBox(34, 34, overhead, 0, 40, 4);
  softBox(26, 30, 2.6, -32, 14, 24);
  softBox(8, 34, 2.2, 38, 10, 8);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(room, 0.03);
  pmrem.dispose();
  made.forEach((x) => x.dispose());
  return target;
}

/** Directions (degrees around the box, height) of the fill lights. Uneven on purpose, so no two walls get the same light. */
const FILL = [[18, 34], [92, 26], [161, 40], [233, 28], [304, 36]] as const;

/** Weak lights from all around, each with its own shadow: together they shade the inside of a box and the gaps under flaps. */
export function fillLights(shadows: boolean, power: number): THREE.DirectionalLight[] {
  return FILL.map(() => {
    const l = new THREE.DirectionalLight(0xffffff, power);
    l.castShadow = shadows;
    l.shadow.mapSize.set(1024, 1024);
    l.shadow.bias = -0.0008; // scene units are mm
    l.shadow.radius = 3;
    return l;
  });
}

/** Put the lights around a box of size `r` and make their shadows cover it. */
export function aimFillLights(lights: readonly THREE.DirectionalLight[], r: number): void {
  lights.forEach((l, i) => {
    const [az, el] = FILL[i]!.map((d) => (d * Math.PI) / 180) as [number, number];
    l.position.set(Math.sin(az) * Math.cos(el) * r * 5, Math.sin(el) * r * 5, Math.cos(az) * Math.cos(el) * r * 5);
    fitShadow(l, r);
  });
}

/** Make the shadow of a light cover a box of size `r` (set `shadow.radius` first). */
export function fitShadow(l: THREE.DirectionalLight, r: number): void {
  // The blur looks this far (mm) around a point; without moving the point off its own wall by as much, the wall would shade itself in specks.
  l.shadow.normalBias = (l.shadow.radius * r * 4) / l.shadow.mapSize.x;
  const c = l.shadow.camera;
  c.left = c.bottom = -r * 2;
  c.right = c.top = r * 2;
  c.far = r * 10;
  c.updateProjectionMatrix();
}

const FULL_SCREEN = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }";

/** How strongly each mesh darkens the floor (0 to 1, 1 when it is not listed): 0 for a piece that lies flat on it. */
export type FloorWeights = ReadonlyMap<THREE.Object3D, number>;

/** Draw only `boxes` (objects of `scene`) with one material into a picture. The material gets each mesh's weight in its `weight` uniform. */
function drawBoxes(renderer: THREE.WebGLRenderer, scene: THREE.Scene, boxes: readonly THREE.Object3D[], weights: FloorWeights, material: THREE.ShaderMaterial, camera: THREE.Camera, into: THREE.WebGLRenderTarget, then: () => void): void {
  const keep = new Set(boxes);
  const hidden = scene.children.filter((o) => o.visible && !keep.has(o));
  const { background, overrideMaterial } = scene;
  const target = renderer.getRenderTarget();
  const alpha = renderer.getClearAlpha();
  const color = renderer.getClearColor(new THREE.Color());
  const shadows = renderer.shadowMap.enabled;
  hidden.forEach((o) => (o.visible = false));
  // One material draws every mesh here, so each mesh sets its own weight just before it is drawn.
  const weighted: { mesh: THREE.Object3D; before: THREE.Object3D["onBeforeRender"]; culled: boolean }[] = [];
  for (const box of boxes) {
    box.traverse((mesh) => {
      if (!(mesh as THREE.Mesh).isMesh) return;
      weighted.push({ mesh, before: mesh.onBeforeRender, culled: mesh.frustumCulled });
      mesh.frustumCulled = false; // the floor shadow puts it elsewhere than where the camera would see it
      mesh.onBeforeRender = () => {
        material.uniforms.weight!.value = weights.get(mesh) ?? 1;
        material.uniformsNeedUpdate = true;
      };
    });
  }
  scene.background = null;
  scene.overrideMaterial = material;
  renderer.shadowMap.enabled = false;
  renderer.setClearColor(0x000000, 0);
  try {
    renderer.setRenderTarget(into);
    renderer.clear();
    renderer.render(scene, camera);
    then();
  } finally {
    renderer.setRenderTarget(target);
    renderer.setClearColor(color, alpha);
    renderer.shadowMap.enabled = shadows;
    scene.overrideMaterial = overrideMaterial;
    scene.background = background;
    hidden.forEach((o) => (o.visible = true));
    for (const { mesh, before, culled } of weighted) {
      mesh.onBeforeRender = before;
      mesh.frustumCulled = culled;
    }
  }
}

/** Soften a picture along one axis with a small bell curve; `step` is the distance between its samples. */
const blurMaterial = () =>
  new THREE.ShaderMaterial({
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
    uniforms: { map: { value: null }, step: { value: new THREE.Vector2() } },
    vertexShader: FULL_SCREEN,
    fragmentShader: `varying vec2 vUv; uniform sampler2D map; uniform vec2 step;
      void main() {
        float sum = 0.0; float w = 0.0;
        for ( int i = -8; i <= 8; i ++ ) { float g = exp( - float( i * i ) / 24.0 ); sum += g * texture2D( map, vUv + step * float( i ) ).r; w += g; }
        gl_FragColor = vec4( sum / w );
      }`,
  });

/** Draws one picture into another through a full-screen material. */
class Pass {
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor() {
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  run(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget): void {
    material.uniforms.map!.value = from.texture;
    this.quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(this.scene, this.camera);
  }

  blur(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, x: number, y: number): void {
    (material.uniforms.step!.value as THREE.Vector2).set(x, y);
    this.run(renderer, material, from, to);
  }

  dispose(): void {
    this.quad.geometry.dispose();
  }
}

/** Darkness of the shadow of a high part, against one that touches the floor. */
const LIGHTEST = "0.55";

/** The main light as the floor sees it, and how soft its shadow gets. */
export interface FloorLight {
  /** Towards the light, length 1. */
  readonly direction: THREE.Vector3;
  /** Width (mm) of the soft edge per mm between the part and its shadow. */
  readonly spread: number;
  /** The softest edge (mm). */
  readonly widest: number;
  /** Height (mm) from which a part makes the lightest shadow; the nearer the floor, the darker. */
  readonly fade: number;
}

/**
 * The shadow of the main light on the floor. Every part is pushed along the light onto the floor, with its height, and the edge
 * is softened by that height: where the box stands on the floor the shadow is full and sharp right up to the wall, and it gets
 * softer and lighter the further it falls from the part that makes it. (Blurring the light's own shadow map by one width everywhere did the
 * opposite: next to an open tray it mixed in the lit floor of the tray, so the shadow was lightest where it should be darkest.)
 * Drawn again only when the box or the light changes.
 */
export class FloorShadow {
  readonly mesh: THREE.Mesh;
  private readonly size = 1024;
  private readonly a = new THREE.WebGLRenderTarget(this.size, this.size);
  private readonly b = new THREE.WebGLRenderTarget(this.size, this.size, { depthBuffer: false });
  private readonly c = new THREE.WebGLRenderTarget(this.size, this.size, { depthBuffer: false });
  private readonly pass = new Pass();
  private readonly smooth = blurMaterial();
  /** Where the picture lies on the floor: its middle, the way its x runs (away from the light) and half its size, in mm. */
  private readonly place = { uMiddle: { value: new THREE.Vector2() }, uAlong: { value: new THREE.Vector2(1, 0) }, uHalf: { value: new THREE.Vector2(1, 1) } };
  private readonly drop = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    blending: THREE.NoBlending,
    uniforms: { ...this.place, weight: { value: 1 }, uLight: { value: new THREE.Vector3(0, 1, 0) }, uFloor: { value: 0 }, uTop: { value: 1 } },
    vertexShader: `uniform vec2 uMiddle; uniform vec2 uAlong; uniform vec2 uHalf; uniform vec3 uLight; uniform float uFloor; uniform float uTop; uniform float weight; varying float vHeight;
      void main() {
        vec4 w = modelMatrix * vec4( position, 1.0 );
        vHeight = ( w.y - uFloor ) / uTop;
        vec2 d = w.xz - uLight.xz / uLight.y * ( w.y - uFloor ) - uMiddle;
        // The part nearest the floor is kept, but a piece that lies flat never hides the shadow of one that stands. (0.99: the base itself, at height 0, is not cut off.)
        gl_Position = vec4( vec2( dot( d, uAlong ), dot( d, vec2( - uAlong.y, uAlong.x ) ) ) / uHalf, 0.99 * ( vHeight - weight ), 1.0 );
      }`,
    fragmentShader: "uniform float weight; varying float vHeight; void main() { gl_FragColor = vec4( weight, weight * clamp( vHeight, 0.0, 1.0 ), 0.0, 1.0 ); }",
  });
  private readonly soften = new THREE.ShaderMaterial({
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
    uniforms: { map: { value: null }, uHalf: this.place.uHalf, uSpread: { value: 0 }, uWidest: { value: 1 }, uTexel: { value: 1 }, uFade: { value: 1 } },
    vertexShader: FULL_SCREEN,
    fragmentShader: `varying vec2 vUv; uniform sampler2D map; uniform vec2 uHalf; uniform float uSpread; uniform float uWidest; uniform float uTexel; uniform float uFade;
      vec2 disk( int i, float count, float turn ) { float t = float( i ) * 2.399963 + turn; return sqrt( ( float( i ) + 0.5 ) / count ) * vec2( cos( t ), sin( t ) ); }
      float width( float height ) { return min( uWidest, uTexel + uSpread * height ); }
      void main() {
        float turn = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
        vec2 perMm = 0.5 / uHalf;
        // How high are the parts whose soft edge reaches this point?
        vec4 here = texture2D( map, vUv );
        float seen = here.r; float height = here.g;
        for ( int i = 0; i < 32; i ++ ) {
          vec2 o = disk( i, 32.0, turn ) * uWidest;
          vec4 s = texture2D( map, vUv + o * perMm );
          if ( s.r < 0.02 ) continue;
          float w = width( s.g / s.r );
          float k = 1.0 - smoothstep( w * 0.8, w * 1.2 + uTexel, length( o ) );
          seen += s.r * k; height += s.g * k;
        }
        if ( seen < 0.001 ) { gl_FragColor = vec4( 0.0 ); return; }
        float reach = width( height / seen );
        float dark = 0.0;
        for ( int i = 0; i < 40; i ++ ) dark += texture2D( map, vUv + disk( i, 40.0, turn ) * reach * perMm ).r;
        // Light from all around fills the shadow of what is higher up.
        gl_FragColor = vec4( dark / 40.0 * mix( 1.0, ${LIGHTEST}, smoothstep( 0.0, 1.0, height / seen * uFade ) ) );
      }`,
  });
  private readonly floor = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { ...this.place, map: { value: this.a.texture }, strength: { value: 0.16 } },
    vertexShader: `uniform vec2 uMiddle; uniform vec2 uAlong; uniform vec2 uHalf; varying vec2 vAt;
      void main() {
        vAt = uv; vec2 q = position.xy * uHalf; vec2 p = uMiddle + uAlong * q.x + vec2( - uAlong.y, uAlong.x ) * q.y;
        gl_Position = projectionMatrix * viewMatrix * vec4( p.x, 0.0, p.y, 1.0 );
      }`,
    fragmentShader: "varying vec2 vAt; uniform sampler2D map; uniform float strength; void main() { gl_FragColor = vec4( 0.0, 0.0, 0.0, texture2D( map, vAt ).r * strength ); }",
    side: THREE.DoubleSide,
  });
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); // not used by the materials, but a picture needs one

  constructor() {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.floor);
    this.mesh.frustumCulled = false; // its place is set in the shader
  }

  set strength(v: number) {
    this.floor.uniforms.strength!.value = v;
  }

  /** Draw the shadow of `boxes` (objects of `scene`), which fill `area` and stand on the height `floor`. */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, boxes: readonly THREE.Object3D[], area: THREE.Box3, floor: number, light: FloorLight, weights: FloorWeights): void {
    const l = light.direction;
    const flat = Math.hypot(l.x, l.z);
    const along = this.place.uAlong.value.set(flat > 1e-6 ? -l.x / flat : 1, flat > 1e-6 ? -l.z / flat : 0);
    const run = flat / l.y;
    // The corners of the box and where the light throws them, measured along and across the light.
    const seen = new THREE.Box2();
    for (const x of [area.min.x, area.max.x]) {
      for (const z of [area.min.z, area.max.z]) {
        const [u, v] = [x * along.x + z * along.y, -x * along.y + z * along.x];
        seen.expandByPoint(new THREE.Vector2(u, v));
        seen.expandByPoint(new THREE.Vector2(u + run * Math.max(0, area.max.y - floor), v));
      }
    }
    const m = seen.getCenter(new THREE.Vector2());
    const half = seen.getSize(this.place.uHalf.value).multiplyScalar(0.5).addScalar(light.widest * 1.2 + 2);
    this.place.uMiddle.value.set(m.x * along.x - m.y * along.y, m.x * along.y + m.y * along.x);
    const top = Math.max(1, area.max.y - floor) * 1.01;
    const drop = this.drop.uniforms;
    (drop.uLight!.value as THREE.Vector3).copy(l);
    drop.uFloor!.value = floor;
    drop.uTop!.value = top;
    const texel = (2 * Math.max(half.x, half.y)) / this.size;
    const soften = this.soften.uniforms;
    soften.uSpread!.value = light.spread * top;
    soften.uWidest!.value = Math.max(texel, light.widest);
    soften.uTexel!.value = texel;
    soften.uFade!.value = top / light.fade;
    drawBoxes(renderer, scene, boxes, weights, this.drop, this.camera, this.a, () => {
      this.pass.run(renderer, this.soften, this.a, this.b);
      // The samples are few and turned from point to point; a last touch takes the grain out.
      const k = 0.5 / this.size;
      this.pass.blur(renderer, this.smooth, this.b, this.c, k, 0);
      this.pass.blur(renderer, this.smooth, this.c, this.b, 0, k);
    });
    this.floor.uniforms.map!.value = this.b.texture;
  }

  dispose(): void {
    for (const x of [this.a, this.b, this.c, this.drop, this.soften, this.smooth, this.floor, this.pass]) x.dispose();
    this.mesh.geometry.dispose();
  }
}

/**
 * The dark, soft contact where the box meets the floor. The box is drawn from below (the nearer the floor, the darker),
 * blurred, and laid on the floor. Drawn again only when the box changes, not on every frame.
 */
export class ContactShadow {
  readonly mesh: THREE.Mesh;
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly a: THREE.WebGLRenderTarget;
  private readonly b: THREE.WebGLRenderTarget;
  private readonly depth: THREE.ShaderMaterial;
  private readonly blur = blurMaterial();
  private readonly floor: THREE.ShaderMaterial;
  private readonly pass = new Pass();

  constructor() {
    const size = 512;
    this.a = new THREE.WebGLRenderTarget(size, size);
    this.b = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
    this.depth = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
      uniforms: { weight: { value: 1 } },
      vertexShader: "varying float vD; void main() { vec4 p = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); vD = p.z * 0.5 + 0.5; gl_Position = p; }",
      fragmentShader: "varying float vD; uniform float weight; void main() { float k = 1.0 - clamp( vD, 0.0, 1.0 ); gl_FragColor = vec4( k * k * k * weight ); }",
    });
    this.floor = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { map: { value: this.a.texture }, seen: { value: new THREE.Matrix4() }, strength: { value: 0.3 } },
      vertexShader: "varying vec2 vAt; uniform mat4 seen; void main() { vec4 w = modelMatrix * vec4( position, 1.0 ); vAt = ( seen * w ).xy * 0.5 + 0.5; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: "varying vec2 vAt; uniform sampler2D map; uniform float strength; void main() { gl_FragColor = vec4( 0.0, 0.0, 0.0, texture2D( map, vAt ).r * strength ); }",
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.floor);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = 0.1; // over the shadow plane, under the box
    this.mesh.renderOrder = 1;
  }

  set strength(v: number) {
    this.floor.uniforms.strength!.value = v;
  }

  /** Draw the contact of `boxes` (objects of `scene`) whose floor area is `area`; `r` is the size of the whole picture. */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, boxes: readonly THREE.Object3D[], area: THREE.Box3, r: number, weights: FloorWeights): void {
    const margin = r * 0.25;
    const cx = (area.min.x + area.max.x) / 2;
    const cz = (area.min.z + area.max.z) / 2;
    const half = Math.max(area.max.x - area.min.x, area.max.z - area.min.z) / 2 + margin;
    const cam = this.camera;
    cam.left = cam.bottom = -half;
    cam.right = cam.top = half;
    cam.near = 0;
    cam.far = r * 0.22; // parts higher than this do not darken the floor
    cam.up.set(0, 0, 1);
    cam.position.set(cx, 0, cz);
    cam.lookAt(cx, 1, cz);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    (this.floor.uniforms.seen!.value as THREE.Matrix4).multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.mesh.position.x = cx;
    this.mesh.position.z = cz;
    this.mesh.scale.set(half * 2, half * 2, 1);

    drawBoxes(renderer, scene, boxes, weights, this.depth, cam, this.a, () => {
      // A narrow and a wide blur: dark at the very edge, then a long soft fade.
      for (const reach of [0.004, 0.011]) {
        const k = (reach * r) / half;
        this.pass.blur(renderer, this.blur, this.a, this.b, k, 0);
        this.pass.blur(renderer, this.blur, this.b, this.a, 0, k);
      }
    });
  }

  dispose(): void {
    this.a.dispose();
    this.b.dispose();
    for (const m of [this.depth, this.blur, this.floor, this.pass]) m.dispose();
    this.mesh.geometry.dispose();
  }
}
