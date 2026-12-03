import * as THREE from 'three';
import {
  BloomEffect,
  BrightnessContrastEffect,
  EffectComposer,
  EffectPass,
  HueSaturationEffect,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  pixelRatio: number;
  shadowMap: number;
  ao: 0 | 1 | 2;
  bloom: boolean;
  smaa: boolean;
  particles: number;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: { pixelRatio: 0.75, shadowMap: 1024, ao: 0, bloom: true, smaa: false, particles: 0.4 },
  medium: { pixelRatio: 1, shadowMap: 2048, ao: 1, bloom: true, smaa: true, particles: 0.7 },
  high: { pixelRatio: 1.25, shadowMap: 2048, ao: 1, bloom: true, smaa: true, particles: 1 },
  ultra: { pixelRatio: 2, shadowMap: 4096, ao: 2, bloom: true, smaa: true, particles: 1 },
};

export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly composer: EffectComposer;
  private renderPass: RenderPass;
  private aoPass: N8AOPostPass;
  private mainPass: EffectPass;
  private smaaPass: EffectPass;
  readonly bloom: BloomEffect;
  private tone: ToneMappingEffect;
  quality: Quality = QUALITY.high;
  qualityName: QualityName = 'high';
  private width = 1;
  private height = 1;

  constructor(readonly canvas: HTMLCanvasElement, private camera: THREE.PerspectiveCamera) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      stencil: false,
      depth: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;

    this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    this.renderPass = new RenderPass(this.scene, camera);
    this.composer.addPass(this.renderPass);

    this.aoPass = new N8AOPostPass(this.scene, camera, 1, 1);
    const c = this.aoPass.configuration;
    c.aoRadius = 1.6;
    c.distanceFalloff = 1.2;
    c.intensity = 2.4;
    c.color = new THREE.Color(0x0a0604);
    c.gammaCorrection = false;
    c.transparencyAware = false;
    c.halfRes = true;
    this.aoPass.setQualityMode('Medium');
    this.composer.addPass(this.aoPass);

    this.bloom = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: 0.92,
      luminanceSmoothing: 0.25,
      intensity: 0.9,
      radius: 0.72,
    });
    this.tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
    const grade = new HueSaturationEffect({ saturation: 0.14, hue: 0 });
    const contrast = new BrightnessContrastEffect({ brightness: 0.0, contrast: 0.08 });
    const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.5 });
    this.mainPass = new EffectPass(camera, this.bloom, this.tone, grade, contrast, vignette);
    this.composer.addPass(this.mainPass);
    this.smaaPass = new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.HIGH }));
    this.composer.addPass(this.smaaPass);
  }

  setQuality(name: QualityName) {
    this.qualityName = name;
    this.quality = QUALITY[name];
    const q = this.quality;
    this.aoPass.enabled = q.ao > 0;
    this.aoPass.configuration.halfRes = q.ao < 2;
    this.aoPass.setQualityMode(q.ao >= 2 ? 'High' : 'Medium');
    this.smaaPass.enabled = q.smaa;
    this.bloom.intensity = q.bloom ? 0.9 : 0;
    this.resize(this.width, this.height);
  }

  resize(w: number, h: number) {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    const pr = Math.min(window.devicePixelRatio || 1, 2) * this.quality.pixelRatio;
    const ratio = Math.min(pr, this.quality.pixelRatio >= 2 ? 2 : 1.5);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
  }

  render(dt: number) {
    this.renderer.info.reset();
    this.composer.render(dt);
  }

  get drawCalls() {
    return this.renderer.info.render.calls;
  }
}
