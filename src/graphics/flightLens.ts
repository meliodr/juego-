import * as THREE from 'three';

/** Distort the finished scene only during fast flight. HUD and reticle render separately in the DOM. */
export class FlightLens {
  private texture?: THREE.FramebufferTexture;
  private readonly size = new THREE.Vector2();
  private readonly scene = new THREE.Scene();
  private readonly screenCamera = new THREE.Camera();
  private readonly material = new THREE.RawShaderMaterial({
    uniforms: { image: { value: null }, strength: { value: 0 }, aspect: { value: 1 } },
    vertexShader: `precision highp float;
      attribute vec3 position;
      varying vec2 screenPos;
      void main() {
        screenPos = position.xy;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `precision highp float;
      varying vec2 screenPos;
      uniform sampler2D image;
      uniform float strength, aspect;
      void main() {
        vec2 metric = screenPos * vec2(aspect,1.);
        float r2 = dot(metric,metric) / (aspect*aspect + 1.);
        // Inverse barrel projection anchored at the optical centre and all four corners.
        vec2 source = screenPos * (1. - strength * .24 * (1. - r2));
        vec2 uv = source*.5 + .5;
        vec2 trail = screenPos * (strength*.078*smoothstep(.025,.58,r2));
        gl_FragColor = texture2D(image,uv)*.4 + texture2D(image,uv-trail*.32)*.3
                     + texture2D(image,uv-trail*.68)*.2 + texture2D(image,uv-trail)*.1;
      }`,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
  });

  constructor() {
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0],3));
    const mesh = new THREE.Mesh(triangle,this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  apply(renderer: THREE.WebGLRenderer, strength: number): void {
    if (strength < .002) return;
    renderer.getDrawingBufferSize(this.size);
    const { x: width, y: height } = this.size;
    if (!this.texture || this.texture.image.width !== width || this.texture.image.height !== height) {
      this.texture?.dispose();
      this.texture = new THREE.FramebufferTexture(width,height);
      this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
      this.material.uniforms.image.value = this.texture;
    }
    this.material.uniforms.strength.value = strength;
    this.material.uniforms.aspect.value = width / height;
    // The default framebuffer already contains antialiasing, tone mapping and the display transform.
    renderer.copyFramebufferToTexture(this.texture);
    const autoClear = renderer.autoClear, autoReset = renderer.info.autoReset;
    renderer.autoClear = renderer.info.autoReset = false;
    try { renderer.render(this.scene,this.screenCamera); }
    finally { renderer.autoClear = autoClear; renderer.info.autoReset = autoReset; }
  }
}
