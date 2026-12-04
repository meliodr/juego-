import * as THREE from 'three';

export class PedestrianShadows {
  readonly mesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(.85, .93).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
      vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}',
      fragmentShader: 'varying vec2 vUv; void main(){vec2 p=vUv*2.-1.;float d=dot(p,p);if(d>1.)discard;gl_FragColor=vec4(.029,.036,.044,.36*(1.-d)*(1.-d));}',
    }), 96);
  private transform = new THREE.Object3D();

  constructor() {
    this.mesh.name = 'contacto-peatonal';
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  add(point: THREE.Vector3, up: THREE.Vector3, orientation: THREE.Quaternion) {
    if (this.mesh.count >= this.mesh.instanceMatrix.count) return;
    this.transform.position.copy(point).addScaledVector(up, .018);
    this.transform.quaternion.copy(orientation);
    this.transform.updateMatrix();
    this.mesh.setMatrixAt(this.mesh.count++, this.transform.matrix);
  }
}
