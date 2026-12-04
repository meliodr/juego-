import * as T from 'three';

/** Brief sheet of condensed water around the moving hero during a transonic crossing. */
export class SonicCone {
  readonly mesh: T.Mesh<T.LatheGeometry,T.ShaderMaterial>;
  private remaining=0;
  private armed=true;
  private readonly direction=new T.Vector3();
  private readonly axis=new T.Vector3(0,1,0);
  crossings=0;

  constructor() {
    const section=[[2.05,-2.5],[1.8,-2.16],[1.19,-1.4],[.64,-.40],[.35,.15]];
    const material=new T.ShaderMaterial({
      transparent:true,side:T.DoubleSide,forceSinglePass:true,depthWrite:false,
      uniforms:{strength:{value:0}},
      vertexShader:`varying vec2 tex; varying vec3 n,eye;
        void main(){tex=uv;vec4 p=modelViewMatrix*vec4(position,1.);eye=-p.xyz;n=normalMatrix*normal;
        gl_Position=projectionMatrix*p;}`,
      fragmentShader:`uniform float strength; varying vec2 tex; varying vec3 n,eye;
        void main(){float rim=1.-abs(dot(normalize(n),normalize(eye)));
        float band=smoothstep(.0,.21,tex.y)*(1.-smoothstep(.56,1.,tex.y));
        float streak=.73+.27*sin(37.699*tex.x+tex.y*5.);
        gl_FragColor=vec4(.83,.91,.94,strength*band*streak*(.18+.68*rim));}`
    });
    this.mesh=new T.Mesh(new T.LatheGeometry(section.map(([r,y])=>new T.Vector2(r,y)),40),material);
    this.mesh.visible=false; this.mesh.renderOrder=4;
  }

  update(dt:number,position:T.Vector3,velocity:T.Vector3,inAir:boolean,visible:boolean):boolean {
    const speed=velocity.length();
    if (!inAir || speed<315) this.armed=true;
    const crossing=inAir && speed>=343 && this.armed;
    if (crossing) {this.crossings++;this.armed=false;this.remaining=.64;}
    if (!inAir) this.remaining=0;
    this.remaining=Math.max(0,this.remaining-dt);
    this.mesh.visible=visible && this.remaining>0;
    if (this.mesh.visible) {
      this.direction.copy(velocity).normalize();
      this.mesh.quaternion.setFromUnitVectors(this.axis,this.direction);
      this.mesh.position.copy(position).setLength(position.length()+.98);
      const age=1-this.remaining/.64;
      this.mesh.material.uniforms.strength.value=Math.sin(Math.PI*Math.sqrt(age));
      this.mesh.scale.setScalar(.75+age*1.1);
    }
    return crossing;
  }
}
