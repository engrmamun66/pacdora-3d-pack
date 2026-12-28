import * as THREE from "three";

/**
 * The photo studio the box stands in: a grey backdrop, soft boxes that reflect on coated paper, a ring of weak lights
 * that darkens the corners the light cannot reach, and a soft shadow where the box touches the floor.
 */

/** Backdrop colours, top to bottom (the same two as CSS for pages that put the canvas over their own background). */
const BACKDROP = ["#c3c3c4", "#e3e3e3"] as const;
export const STUDIO_BACKDROP_CSS = `linear-gradient(${BACKDROP[0]}, ${BACKDROP[1]})`;

export function studioBackdrop(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 512;
  const c = canvas.getContext("2d")!;
  const g = c.createLinearGradient(0, 0, 0, canvas.height);
  g.addColorStop(0, BACKDROP[0]);
  g.addColorStop(1, BACKDROP[1]);
  c.fillStyle = g;
  c.fillRect(0, 0, canvas.width, canvas.height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Neutral grey room with a large soft box overhead, one at the front left and a narrow one at the right: the light on every face, and what glossy paper reflects. */
export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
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
  softBox(34, 34, 3.2, 0, 40, 4);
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
export function fillLights(shadows: boolean): THREE.DirectionalLight[] {
  return FILL.map(() => {
    const l = new THREE.DirectionalLight(0xffffff, 0.5);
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

/**
 * The floor's shadow material: only the main light (the first one that casts a shadow) draws on the floor, with a wide
 * soft edge. The fill lights would add five more outlines. `uSoft` is the blur in shadow map texels. `uLow` is how far above
 * the floor (as a share of the light's depth) a part must be to darken it: a sheet that lies on the floor casts nothing.
 */
export function floorShadowMaterial(): THREE.ShadowMaterial & { uSoft: { value: number }; uLow: { value: number } } {
  const uSoft = { value: 1 };
  const uLow = { value: 0 };
  const m = new THREE.ShadowMaterial({ opacity: 0.18, depthWrite: false });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uSoft = uSoft;
    sh.uniforms.uLow = uLow;
    sh.fragmentShader = sh.fragmentShader.replace(
      "#include <shadowmask_pars_fragment>",
      `uniform float uSoft;
      uniform float uLow;
      float getShadowMask() {
        #if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0
          vec4 at = vDirectionalShadowCoord[ 0 ];
          at.xyz /= at.w;
          if ( at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0 || at.z > 1.0 ) return 1.0;
          float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
          float lit = 0.0;
          for ( int i = 0; i < 32; i ++ ) {
            lit += texture( directionalShadowMap[ 0 ], vec3( at.xy + vogelDiskSample( i, 32, phi ) * uSoft / directionalLightShadows[ 0 ].shadowMapSize, at.z - uLow + directionalLightShadows[ 0 ].shadowBias ) );
          }
          return lit / 32.0;
        #else
          return 1.0;
        #endif
      }`,
    );
  };
  return Object.assign(m, { uSoft, uLow });
}

const FULL_SCREEN = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }";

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
  private readonly blur: THREE.ShaderMaterial;
  private readonly floor: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;
  private readonly quadScene = new THREE.Scene();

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
    this.blur = new THREE.ShaderMaterial({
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
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blur);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  set strength(v: number) {
    this.floor.uniforms.strength!.value = v;
  }

  /**
   * Draw the contact of `boxes` (objects of `scene`) whose floor area is `area`; `r` is the size of the whole picture.
   * `weights` says how strongly each mesh darkens the floor (0 to 1, 1 when it is not listed): 0 for a piece that lies flat on it.
   */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, boxes: readonly THREE.Object3D[], area: THREE.Box3, r: number, weights: ReadonlyMap<THREE.Object3D, number>): void {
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

    const keep = new Set(boxes);
    const hidden = scene.children.filter((o) => o.visible && !keep.has(o));
    const { background, overrideMaterial } = scene;
    const target = renderer.getRenderTarget();
    const alpha = renderer.getClearAlpha();
    const color = renderer.getClearColor(new THREE.Color());
    const shadows = renderer.shadowMap.enabled;
    hidden.forEach((o) => (o.visible = false));
    // One material draws every mesh here, so each mesh sets its own weight just before it is drawn.
    const weighted: { mesh: THREE.Object3D; before: THREE.Object3D["onBeforeRender"] }[] = [];
    for (const box of boxes) {
      box.traverse((mesh) => {
        if (!(mesh as THREE.Mesh).isMesh) return;
        weighted.push({ mesh, before: mesh.onBeforeRender });
        mesh.onBeforeRender = () => {
          this.depth.uniforms.weight!.value = weights.get(mesh) ?? 1;
          this.depth.uniformsNeedUpdate = true;
        };
      });
    }
    scene.background = null;
    scene.overrideMaterial = this.depth;
    renderer.shadowMap.enabled = false;
    renderer.setClearColor(0x000000, 0);
    try {
      renderer.setRenderTarget(this.a);
      renderer.clear();
      renderer.render(scene, cam);
      // A narrow and a wide blur: dark at the very edge, then a long soft fade.
      for (const reach of [0.004, 0.011]) {
        const k = (reach * r) / half;
        this.pass(renderer, this.a, this.b, k, 0);
        this.pass(renderer, this.b, this.a, 0, k);
      }
    } finally {
      renderer.setRenderTarget(target);
      renderer.setClearColor(color, alpha);
      renderer.shadowMap.enabled = shadows;
      scene.overrideMaterial = overrideMaterial;
      scene.background = background;
      hidden.forEach((o) => (o.visible = true));
      for (const { mesh, before } of weighted) mesh.onBeforeRender = before;
    }
  }

  private pass(renderer: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, x: number, y: number): void {
    this.blur.uniforms.map!.value = from.texture;
    (this.blur.uniforms.step!.value as THREE.Vector2).set(x, y);
    renderer.setRenderTarget(to);
    renderer.render(this.quadScene, this.camera);
  }

  dispose(): void {
    this.a.dispose();
    this.b.dispose();
    for (const m of [this.depth, this.blur, this.floor]) m.dispose();
    this.mesh.geometry.dispose();
    this.quad.geometry.dispose();
  }
}
