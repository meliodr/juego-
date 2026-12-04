import * as THREE from 'three';

/** Ray/box room impostors behind the actual recessed glazing. The mullions and daylight reflections stay in front. */
export function shadeApartmentWindows(material: THREE.MeshStandardMaterial, intensity: () => number): void {
  material.onBeforeCompile = shader => {
    shader.uniforms.uRoomLight = {get value() { return intensity(); }};
    shader.vertexShader = 'varying vec3 vApartmentCell;\n'+shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      #ifdef USE_INSTANCING
        vApartmentCell = floor(instanceMatrix[3].xyz * 0.77);
      #else
        vApartmentCell = floor(modelMatrix[3].xyz * 0.77);
      #endif
      #include <project_vertex>`);
    shader.fragmentShader = 'uniform float uRoomLight; varying vec3 vApartmentCell;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      vec3 roomGlow = vec3(0.);
      vec2 px = vMapUv * vec2(512.,384.);
      float col = floor((px.x-28.)/166.);
      float row = floor(px.y/192.);
      vec2 localPx = vec2(px.x-(28.+col*166.), mod(px.y,192.)-38.);
      vec2 q = localPx / vec2(118.,127.);
      // Compute the view-space window basis outside divergent flow for stable derivatives.
      vec3 dp1=dFdx(-vViewPosition), dp2=dFdy(-vViewPosition);
      vec2 du1=dFdx(vMapUv), du2=dFdy(vMapUv);
      vec3 tu=dp1*du2.y-dp2*du1.y, tv=dp2*du1.x-dp1*du2.x;
      float detSign = sign(du1.x*du2.y-du1.y*du2.x);
      // Fade to the painted glazing as a 118-texel window falls below six screen pixels.
      vec2 texelsPerPixel=max(abs(du1),abs(du2))*vec2(512.,384.);
      float roomDetail=1.-smoothstep(12.,22.,max(texelsPerPixel.x,texelsPerPixel.y));
      bool glass=col>=0. && col<3. && q.x>.035 && q.y>.045 && q.x<.966 && q.y<.965 &&
          abs(localPx.x-57.)>2.4 && abs(localPx.y-82.)>2.4;
      float seed=fract(sin(dot(vApartmentCell,vec3(.137,.193,.257))+col*31.71+row*74.32)*437.58);
      if(glass && seed>.66) roomGlow=vec3(.16,.112,.068)*uRoomLight;
      if (roomDetail>0. && glass && dot(tu,tu)>1e-12 && dot(tv,tv)>1e-12) {
        vec3 look=normalize(vViewPosition);
        vec3 tangent=normalize(tu)*detSign, bitangent=normalize(tv)*detSign;
        vec3 wn=normalize(cross(tangent,bitangent));
        float face=abs(dot(wn,look));
        // Vary room depth by bay. A neighbouring flat can contain a deeper living room or a shallow landing.
        float roomDepth=mix(.88,1.7,fract(seed*6.7));
        vec3 ray=vec3(-dot(tangent,look),-dot(bitangent,look),-max(.07,face)/roomDepth);
        vec3 start=vec3(q,1.);
        vec3 bound=vec3(step(vec2(0.),ray.xy),0.);
        vec3 t=(bound-start)/(sign(ray+1e-7)*max(abs(ray),vec3(.0001)));
        float hit=min(t.x,min(t.y,t.z));
        vec3 p=clamp(start+ray*hit,0.,1.);
        vec3 paint=mix(vec3(.31,.26,.18),vec3(.21,.30,.29),seed);
        vec3 interior=paint;
        if (t.z<=t.x && t.z<=t.y) {
          interior*=.82+.16*p.y;
          // A picture frame and occasional curtains sit on the back wall.
          if(abs(p.x-(.3+seed*.38))<.145 && abs(p.y-.59)<.185) {
            interior=vec3(.070,.055,.037);
            if(abs(p.x-(.3+seed*.38))<.122 && abs(p.y-.59)<.158) {
              interior=mix(vec3(.33,.24,.14),vec3(.15,.26,.25),smoothstep(.32,.63,p.y+sin(12.*p.x)*.06));
            }
          }
          if(p.x>.76+.16*seed) interior=mix(interior,vec3(.37,.31,.23),.65+.15*sin(p.x*110.));
          if(p.y<.20 && p.x>.22 && p.x<.70) interior=vec3(.13,.105,.072);
          if(seed<.31) {
            float shelves=step(.55,p.x)*step(p.y,.68)*step(.145,p.y);
            interior=mix(interior,vec3(.11,.075,.047),shelves*.75);
            float books=step(.18,fract(p.x*28.))*step(.14,fract(p.y*6.4));
            interior+=shelves*books*mix(vec3(.13,.045,.022),vec3(.056,.12,.086),fract(floor(p.x*28.)*.37));
          } else if(seed>.72) {
            float lamp=max(0.,1.-length((p.xy-vec2(.26,.50))*vec2(9.,14.)));
            interior+=vec3(.54,.30,.09)*lamp*(.4+uRoomLight);
          }
        } else if (t.y<t.x) {
          interior = ray.y<0. ? vec3(.15,.098,.065)*(.8+.17*sin(p.x*26.)) : paint*1.25;
        } else {
          interior*=.59+.18*p.z;
        }
        interior *= .62 + .34*p.z;
        float blind = .97-.40*fract(seed*4.7);
        if(q.y>blind && seed>.39) interior=mix(vec3(.36,.32,.24),vec3(.24,.21,.17),smoothstep(.4,.75,fract(q.y*36.)));
        // Condensation and dust gather along the lower seal, where the glass meets the frame.
        float seal=(1.-smoothstep(.045,.105,q.y))*(.55+.22*sin(q.x*31.+seed*17.));
        interior=mix(interior,vec3(.44,.47,.43),seal*.23);
        float reflection=.16+.65*pow(1.-face,3.);
        diffuseColor.rgb=mix(diffuseColor.rgb,interior,(1.-reflection)*roomDetail);
        if(seed>.66) roomGlow=mix(roomGlow,interior*vec3(1.,.76,.48)*uRoomLight,roomDetail);
      }`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += roomGlow;');
  };
}
