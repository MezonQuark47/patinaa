import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

const PAPER = new THREE.Color("#ecebe7");
const INK = new THREE.Color("#101113");
const CAMERA_Z = 7.2;
const FOV = 32;
const BACK_Z = -3.2;

const BACK_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// The wall behind the glass: two words cross-fading, on paper with a soft pool of light.
const BACK_FRAG = /* glsl */ `
uniform sampler2D uA;
uniform sampler2D uB;
uniform float uMix;
uniform vec3 uPaper;
uniform vec3 uInk;
varying vec2 vUv;
void main() {
  float a = texture2D(uA, vUv).a;
  float b = texture2D(uB, vUv).a;
  float ink = mix(a, b, smoothstep(0.0, 1.0, uMix));
  vec2 c = (vUv - 0.5) * vec2(2.0, 1.0);
  float pool = exp(-dot(c, c) * 1.6);
  vec3 paper = uPaper * (0.9 + 0.12 * pool);
  gl_FragColor = vec4(mix(paper, uInk, ink), 1.0);
  #include <colorspace_fragment>
}
`;

/** A brilliant cut, turned on a lathe: crown, girdle, pavilion. */
function brilliant() {
  const profile = [
    new THREE.Vector2(0.0001, -1.25),
    new THREE.Vector2(1.28, 0.12),
    new THREE.Vector2(1.28, 0.2),
    new THREE.Vector2(0.78, 0.62),
    new THREE.Vector2(0.0001, 0.62),
  ];
  const geo = new THREE.LatheGeometry(profile, 16);
  geo.computeVertexNormals();
  return geo;
}

export type Shape = "gem" | "lens" | "rings" | "vault";

export class Vitrine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
  readonly shapes: Record<Shape, THREE.Group>;
  private back: THREE.ShaderMaterial;
  private words: THREE.CanvasTexture[] = [];
  private shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private tilt = new THREE.Vector2();
  private tiltTarget = new THREE.Vector2();
  private last = performance.now();
  private elapsed = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.background = PAPER.clone();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.02).texture;
    pmrem.dispose();
    const key = new THREE.DirectionalLight("#ffffff", 2.2);
    key.position.set(2.5, 4, 5);
    this.scene.add(key);

    this.camera.position.set(0, 0.15, CAMERA_Z);
    this.camera.lookAt(0, 0, 0);

    this.back = new THREE.ShaderMaterial({
      vertexShader: BACK_VERT,
      fragmentShader: BACK_FRAG,
      uniforms: {
        uA: { value: null },
        uB: { value: null },
        uMix: { value: 0 },
        uPaper: { value: PAPER },
        uInk: { value: INK },
      },
    });
    const backH = 2 * (CAMERA_Z - BACK_Z) * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * 1.12;
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(backH * 2, backH), this.back);
    wall.position.z = BACK_Z;
    this.scene.add(wall);

    const glass = (flat = false, dispersion = 2.2) =>
      new THREE.MeshPhysicalMaterial({
        color: "#ffffff",
        metalness: 0,
        roughness: 0.03,
        transmission: 1,
        thickness: 1.3,
        ior: 1.62,
        dispersion,
        iridescence: 0.28,
        iridescenceIOR: 1.35,
        clearcoat: 1,
        clearcoatRoughness: 0.02,
        attenuationColor: new THREE.Color("#eef1f6"),
        attenuationDistance: 4,
        envMapIntensity: 1.3,
        flatShading: flat,
      });

    const gem = new THREE.Group();
    const stone = new THREE.Mesh(brilliant(), glass(true, 5.5));
    stone.rotation.x = 0.42;
    gem.add(stone);

    const lens = new THREE.Group();
    lens.add(new THREE.Mesh(new THREE.SphereGeometry(1.2, 96, 64), glass()));

    const rings = new THREE.Group();
    const ringGeo = new THREE.TorusGeometry(0.86, 0.2, 48, 180);
    const r1 = new THREE.Mesh(ringGeo, glass());
    r1.position.x = -0.46;
    const r2 = new THREE.Mesh(ringGeo, glass());
    r2.position.x = 0.46;
    r2.rotation.y = Math.PI / 2;
    rings.add(r1, r2);

    const vault = new THREE.Group();
    vault.add(new THREE.Mesh(new RoundedBoxGeometry(1.7, 1.7, 1.7, 8, 0.2), glass()));

    this.shapes = { gem, lens, rings, vault };
    for (const g of Object.values(this.shapes)) {
      g.scale.setScalar(0.0001);
      g.visible = false;
      this.scene.add(g);
    }

    const shade = document.createElement("canvas");
    shade.width = shade.height = 256;
    const g = shade.getContext("2d")!;
    const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, "rgba(16,17,19,0.32)");
    grad.addColorStop(0.5, "rgba(16,17,19,0.1)");
    grad.addColorStop(1, "rgba(16,17,19,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(3.4, 1.1),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shade), transparent: true, depthWrite: false, toneMapped: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = -1.75;
    this.scene.add(this.shadow);
  }

  /**
   * Paints each word once, in the page's display face. The first spans the view:
   * the wall runs past the screen's edges, so two thirds of it is about as wide
   * as a laptop screen shows. The rest stay narrow enough to sit behind the
   * glass and clear of the copy.
   */
  setWords(words: string[], family: string) {
    this.words.forEach((t) => t.dispose());
    this.words = words.map((word, i) => {
      const c = document.createElement("canvas");
      c.width = 2560;
      c.height = 1280;
      const g = c.getContext("2d")!;
      const lines = word.split("\n");
      let size = 520;
      g.font = `300 ${size}px ${family}`;
      g.letterSpacing = `${-size * 0.03}px`;
      const widest = Math.max(...lines.map((l) => g.measureText(l).width));
      size = Math.min(size, (size * c.width * (i === 0 ? 0.67 : 0.4)) / widest);
      g.font = `300 ${size}px ${family}`;
      g.letterSpacing = `${-size * 0.03}px`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = "#000";
      const lead = size * 0.9;
      lines.forEach((line, k) => {
        g.fillText(line, c.width / 2, c.height / 2 + size * 0.04 + (k - (lines.length - 1) / 2) * lead);
      });
      const tex = new THREE.CanvasTexture(c);
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      return tex;
    });
    this.setWord(0);
  }

  /** Fractional index: 1.5 is halfway between the second and third word. */
  setWord(w: number) {
    if (!this.words.length) return;
    const k = Math.max(0, Math.min(this.words.length - 1, Math.floor(w)));
    const next = Math.min(this.words.length - 1, k + 1);
    this.back.uniforms.uA.value = this.words[k];
    this.back.uniforms.uB.value = this.words[next];
    this.back.uniforms.uMix.value = Math.min(1, Math.max(0, w - k));
  }

  pointer(x: number, y: number) {
    this.tiltTarget.set(x, y);
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  render(scales: Record<Shape, number>, spin: number, lift: number) {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.elapsed += dt;
    this.tilt.lerp(this.tiltTarget, 1 - Math.pow(0.03, dt));

    let shadow = 0;
    for (const [name, group] of Object.entries(this.shapes) as [Shape, THREE.Group][]) {
      const s = scales[name];
      group.visible = s > 0.002;
      group.scale.setScalar(Math.max(0.0001, s));
      group.position.y = lift + Math.sin(this.elapsed * 0.8) * 0.06;
      group.rotation.set(
        0.18 + this.tilt.y * 0.35,
        this.elapsed * 0.22 + spin + this.tilt.x * 0.6,
        name === "rings" ? Math.sin(this.elapsed * 0.4) * 0.25 : 0,
      );
      shadow = Math.max(shadow, s);
    }
    this.shadow.material.opacity = Math.min(1, shadow);
    this.shadow.scale.setScalar(0.6 + shadow * 0.5);

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.words.forEach((t) => t.dispose());
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const m = mesh.material as THREE.MeshBasicMaterial | undefined;
      if (m) {
        m.map?.dispose();
        m.dispose();
      }
    });
    this.scene.environment?.dispose();
    this.renderer.dispose();
  }
}
