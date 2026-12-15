import * as THREE from 'three'

// All positions in metres. The same panorama supplies the sky, water and glazing.
const view = `
  uniform sampler2D lake;
  uniform float night;
  uniform float clockTime;
  vec3 panorama(vec3 d) {
    float a = atan(d.z,d.x)/6.2831853+.5;
    float v = clamp(.358+asin(clamp(d.y,-1.,1.))*.84,0.,1.);
    vec2 uv = vec2(abs(fract(a*2.)*2.-1.),v);
    vec3 c = texture2D(lake,uv).rgb;
    c = mix(c,vec3(.24,.47,.84),smoothstep(.78,1.,v));
    float sun = max(dot(d,normalize(vec3(15.,6.,10.))),0.);
    vec3 noon = c*vec3(1.05,.96,.87)+vec3(1.,.74,.46)*(.24*pow(sun,7.)+2.5*pow(sun,350.));
    vec3 dusk = c*vec3(.02,.045,.09)+vec3(.002,.005,.014);
    return mix(noon,dusk,night);
  }
`

export function skyMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms, side:THREE.BackSide, depthWrite:false,
    vertexShader: `
      varying vec3 direction;
      void main(){
        direction=position;
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: view + `
      varying vec3 direction;
      float hash(vec2 p){return fract(sin(dot(p,vec2(123.34,28.13)))*452.3);}
      void main(){
        vec3 d=normalize(direction);
        float angle=atan(d.z,d.x)/6.2831853+.5;
        vec3 color=panorama(d);
        if(night>0.){
          vec2 stars=vec2(angle*900.,d.y*142.);
          if(hash(floor(stars))>.982 && d.y>.24)
            color+=night*vec3(.56)*(1.-smoothstep(.0,.19,length(fract(stars)-.5)));
          float moon=distance(d,normalize(vec3(.32,.31,.93)));
          color+=night*vec3(.83,.88,1.)*(1.-smoothstep(.027,.029,moon)+.085*exp(-moon*12.));
          vec2 town=vec2(angle*1540.,d.y*300.);
          if(d.y>-.01 && d.y<.042 && hash(floor(town))>.94)
            color+=night*vec3(1.8,1.12,.35)*(1.-smoothstep(.12,.42,length(fract(town)-.5)));
        }
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }
    `,
  })
}

// Two monochrome Cycles passes share one texture. GLTF UVs start at the top.
// Limit the mip level so adjacent UV islands don't bleed into small trim.
const lighting = `
  float lod = clamp(log2(max(1.,2048.*length(fwidth(atlasUV)))),0.,1.55);
  vec2 uvLight = vec2(atlasUV.x,atlasUV.y*.5);
  float sunLux = textureLod(irradianceMap,uvLight,lod).r;
  float lampLux = textureLod(irradianceMap,uvLight+vec2(0.,.5),lod).r;
  sunLux *= sunLux * 1.35;
  lampLux *= lampLux * .85;
  vec3 dayLight = sunLux * vec3(1.13,1.08,.98) + lampLux * vec3(.32,.294,.258);
  vec3 lampLight = lampLux * vec3(.88,.57,.32) + vec3(.015,.031,.078)*sunLux;
  vec3 baked = mix(dayLight,lampLight,night);
  totalDiffuse = diffuseColor.rgb * (baked+vec3(.043-.038*night)) * (1.-metalnessFactor);
  totalSpecular *= clamp(.14 + dot(baked,vec3(.75)), .12, 1.35);
`

// Neutral tone mapping keeps catalogue tile colours true. Furnishings are muted so they don't compete.
const softer = `
  totalDiffuse = mix(vec3(dot(totalDiffuse,vec3(.2126,.7152,.0722))),totalDiffuse,.8);
`

// Tiles drop in, settle with one small bounce and lie flat. worldP stays at the final place.
const falling = `
  side = edge;
  float k = clamp((lay*1.24-tile.w)/.24,0.,1.);
  float land = min(1.,k/.72);
  float high = 1.-land*land + .05*sin(3.14159*clamp((k-.72)/.28,0.,1.));
  float turn = loose*(1.-land)*(.35+.5*fract(tile.w*47.3));
  vec3 rel = (transformed-tile.xyz)*smoothstep(0.,.2,k);
  vec3 axis = normalize(cross(normal,vec3(.31,.17,.93)));
  rel = rel*cos(turn)+cross(axis,rel)*sin(turn)+axis*dot(axis,rel)*(1.-cos(turn));
  transformed = tile.xyz+rel+drop*high*loose;
`

function finish(mat, uniforms, key, { baked=true, tint='', normal='', gloss='', final='', move='', extras={} }={}) {
  mat.customProgramCacheKey = () => key + Number(baked)
  mat.dithering = true // Hides 8-bit steps in soft shadows.
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, extras)
    const vars = 'varying vec3 worldP; varying vec3 worldN; varying vec2 atlasUV;\n'
    shader.vertexShader = vars + (move && 'attribute vec4 tile; attribute float loose; attribute float edge; varying float side; uniform float lay; uniform vec3 drop;\n') + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      worldP = (modelMatrix * vec4(position,1.)).xyz;
      worldN = inverseTransformDirection(transformedNormal,viewMatrix);
      atlasUV = uv;
    `+move)
    shader.fragmentShader = vars + (move && 'varying float side;\n') + view + `
      uniform sampler2D irradianceMap;
      uniform sampler2D grain;
      uniform sampler2D facade;
      uniform sampler2D mirrorMap;
      uniform float mirrorOn;
      uniform vec2 mirrorRes;
      uniform float hires;
      uniform float polish;
      uniform vec3 joint;
      uniform float halfGap;
      uniform float vertical;
      uniform float stagger;
      vec2 planar(vec3 p,vec3 n) {
        vec3 a=abs(n);
        return a.y>max(a.x,a.z) ? p.xz : a.z>a.x ? p.xy : p.zy;
      }
    ` + shader.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n'+tint)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n'+gloss)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n'+normal)
      .replace('#include <transmission_fragment>', (baked ? lighting : '')+(/^(wall|floor)/.test(key) ? '' : softer)+'\n#include <transmission_fragment>')
      .replace('#include <opaque_fragment>', final+'\n#include <opaque_fragment>')
  }
  return mat
}

export function glass(uniforms) {
  const mat = new THREE.MeshStandardMaterial({transparent:true,depthWrite:false,roughness:.09})
  return finish(mat,uniforms,'glazing',{ baked:false,final:`
    vec3 incident = normalize(worldP-cameraPosition);
    float fresnel = pow(1.-abs(dot(incident,normalize(worldN))),4.);
    vec3 reflection = reflect(incident,normalize(worldN));
    reflection.y = max(reflection.y,.015);
    outgoingLight = .65*panorama(reflection)+vec3(.015,.025,.028)+totalSpecular*.12;
    diffuseColor.a = .115 + .44*fresnel;
  ` })
}

export function water(uniforms, lake=false) {
  const mat = new THREE.MeshStandardMaterial({color:0x15545b,roughness:.23})
  mat.name = lake ? 'lake' : 'water'
  return finish(mat,uniforms,lake?'lake':'pool',{baked:false,final:`
    vec2 pos = worldP.xz;
    vec2 offset = clockTime*vec2(.017,-.026);
    vec2 ripples = texture2D(grain,pos*.16+offset).gg + texture2D(grain,pos.yx*.075-offset).gr - 1.;
    vec3 wave = normalize(vec3(ripples.x*.32,1.,ripples.y*.23));
    vec3 dir = normalize(worldP-cameraPosition);
    vec3 reflected = reflect(dir,wave);
    reflected.y = abs(reflected.y);
    float fresnel = pow(1.-max(0.,dot(-dir,wave)),3.);
    float sparkle = pow(max(dot(reflected,normalize(vec3(15.,6.,10.))),0.),180.);
    vec3 sky = panorama(reflected);
    // Intersect the reflected ray with the cached front elevation.
    if (worldP.y > -.2 && worldP.y < .2 && reflected.z < -.02) {
      vec3 hit = worldP + reflected*((5.-worldP.z)/reflected.z);
      vec2 uvFacade = vec2(.5+hit.x/22.,hit.y/7.4);
      if (abs(hit.x)<10.9 && hit.y>0. && hit.y<7.26)
        sky=mix(sky,texture2D(facade,uvFacade).rgb,
          .84*smoothstep(0.,.076,min(.5-abs(.5-uvFacade.x),1.-uvFacade.y)));
    }
    ${lake ? `
      vec3 deep = mix(vec3(.075,.184,.22),vec3(.006,.017,.03),night);
      outgoingLight = mix(deep,sky,.32+.43*fresnel);
      outgoingLight = mix(outgoingLight,panorama(dir),smoothstep(44.,87.,length(pos)));
    ` : `
      vec2 edge = worldP.y>2. ? vec2(4.64,2.15)-abs(pos-vec2(5.12,-10.48))
        : vec2(4.11,5.1)-abs(vec2(abs(pos.x),pos.y)-vec2(6.15,10.7));
      float depth = smoothstep(.0,1.42,min(edge.x,edge.y));
      vec3 deep = mix(vec3(.058,.36,.32),vec3(.009,.115,.13),depth);
      deep *= (1.+ripples.x*.44)*mix(1.,.32,night);
      deep += night*vec3(.02,.42,.52)*exp(-length(vec2(sin(pos.x*1.45),edge.y))*2.);
      sky *= mix(vec3(.23,.47,.57),vec3(.44,.64,.68),night);
      outgoingLight = mix(deep,sky,.135+.57*fresnel);
    `}
    outgoingLight += sparkle*vec3(2.2,1.64,.97)*(1.-night);
  `})
}

export function finishModel(scene, uniforms) {
  const panels = {}
  scene.updateMatrixWorld(true)
  scene.traverse(mesh => {
    if (!mesh.isMesh) return
    const id = mesh.material.name
    if (id.includes('-')) {
      panels[id] = mesh
      return
    }
    const baked = mesh.parent.name === 'Architecture'
    mesh.castShadow = !['glow','pane','water'].includes(id)
    mesh.receiveShadow = !baked
    if (id === 'pane') { mesh.material=glass(uniforms); return }
    if (id === 'water') { mesh.material=water(uniforms); return }
    const mat = mesh.material = mesh.material.clone()
    mat.side = THREE.FrontSide
    if (id === 'glow') mat.emissive.set('#ffeedd')
    if (['bronze','gold','slate','ink'].includes(id)) {
      mat.metalness = id === 'ink' ? .45 : .88
      mat.roughness = id === 'slate' ? .075 : .25
    }
    if (id === 'ceramic' || id === 'chalk') mat.roughness = .24
    if (id === 'olive' || id === 'moss') mat.side = THREE.DoubleSide
    const wood = id === 'walnut' || id === 'oak'
    const fabric = ['linen','navy','cream','rust','sage','peach'].includes(id)
    const stone = ['stone','lime','sand','chalk'].includes(id)
    const texture = wood || fabric || stone
    if (id === 'slate') {
      // The bathroom mirror reflects the opposite picture window.
      finish(mat,uniforms,'mirror',{baked:false,final:`
        vec3 r = reflect(normalize(worldP-cameraPosition),normalize(worldN));
        vec3 windowHit = worldP + r*((-5.49-worldP.z)/min(r.z,-.01));
        vec3 reflectedRoom = mix(vec3(.14,.081,.043),vec3(.023,.013,.009),night);
        if (windowHit.y>3.64 && windowHit.y<6.72 && windowHit.x>1.5 && windowHit.x<9.95) {
          float frame = smoothstep(.0,.026,abs(fract(windowHit.x*.57+.5)-.5));
          reflectedRoom = panorama(r)*frame;
        }
        outgoingLight = .7*reflectedRoom+totalSpecular*.08;
      `})
      return
    }
    finish(mat,uniforms,wood ? 'timber' : fabric ? 'fabric' : stone ? 'stone' : 'plain',{
      baked,
      tint:texture ? `
        vec2 planeUV = planar(worldP,worldN);
        vec3 grainTex = texture2D(grain,planeUV*vec2(.95,.56)).rgb;
        float fibre = texture2D(grain,planeUV*3.1).b-.5;
        ${wood ? `
          float board=floor(planeUV.x*5.);
          float g=texture2D(grain,planeUV*vec2(1.1,.5)+board*vec2(.37,.418)).r;
          float seam=smoothstep(.0,.012,abs(fract(planeUV.x*5.+.5)-.5));
          diffuseColor.rgb *= vec3(1.06,.97,1.)*(.45+g*1.05+.07*sin(board*47.))*(.6+.4*seam);
        ` : fabric ? `
          float weave = texture2D(grain,planeUV*3.4).b-.5;
          diffuseColor.rgb *= 1.12+weave*.75+(grainTex.g-.5)*.08;
        ` : 'diffuseColor.rgb *= 1.+(grainTex.g-.5)*.27+fibre*.12;'}
      ` : '',
      gloss:texture ? 'roughnessFactor=clamp(roughnessFactor+fibre*.25,.12,1.);' : '',
      normal:texture ? 'normal=normalize(normal+vec3(grainTex.g-.5,fibre,grainTex.r-.5)*.065);' : '',
    })
  })
  for (const panel of Object.values(panels)) panel.removeFromParent()
  return panels
}

// Keep the original Kajaria face and physical module size independent of baked UVs.
export function tileMaterial(map, choice, wall, uniforms, fall) {
  const mat = new THREE.MeshStandardMaterial({map,roughness:wall ? .33 : .4,side:THREE.DoubleSide})
  return finish(mat,uniforms,(wall?'wall':'floor')+(fall ? '-lay' : ''),{
    move:fall ? falling : '',
    extras:{
      ...fall,
      joint:{value:new THREE.Color(choice.color)}, halfGap:{value:choice.width/2000},
      hires:{value:Number(choice.hires)}, polish:{value:choice.outdoor ? .3 : 1},
      vertical:{value:Number(choice.pattern==='Vertical')}, stagger:{value:Number(choice.pattern==='Staggered')},
    },
    tint:`
      vec2 metres = planar(worldP,worldN);
      metres = mix(metres,metres.yx,vertical);
      vec2 size = ${wall ? 'vec2(.6,.3)' : 'vec2(1.2,.6)'};
      vec2 cell = metres/size;
      vec2 dx = dFdx(cell), dy = dFdy(cell);
      cell.x += stagger*.5*mod(floor(cell.y),2.);
      vec2 dist = (fract(cell+.5)-.5)*size;
      vec2 aa = max(fwidth(metres),vec2(.0001));
      vec2 cover = smoothstep(halfGap-aa*.5,halfGap+aa*.5,abs(dist));
      float face = cover.x*cover.y;
      vec2 id = floor(cell);
      vec2 rnd = fract(sin(vec2(dot(id,vec2(12.99,78.23)),dot(id,vec2(39.35,11.14))))*vec2(4375.5,2373.1));
      ${wall ? 'vec3 tileColor = textureGrad(map,cell,dx,dy).rgb;' : `
      // The catalogue face covers 855 x 600 mm; the small swatch covers a whole tile.
      vec2 k = vec2(mix(1.,1.2/.855,hires),1.);
      vec3 tileColor = textureGrad(map,fract(cell)*k+rnd*3.7*hires,dx*k,dy*k).rgb;
      tileColor *= 1.+(rnd.x-.5)*.03;`}
      float micro = texture2D(grain,metres*.93).g-.5;
      diffuseColor.rgb = mix(joint*.76,tileColor*(1.+micro*.13),face);
    `+(fall ? 'if (side>.01) { diffuseColor.rgb=vec3(.78,.67,.56)*side; face=0.; } // Bare clay edges.\n' : ''),
    gloss:'roughnessFactor=mix(.92,roughnessFactor+micro*.34,face);',
    final: wall ? '' : `
      vec2 screen = gl_FragCoord.xy*mirrorRes;
      vec3 toEye = normalize(cameraPosition-worldP);
      float cosine = clamp(toEye.y,0.,1.);
      float fres = .045+.955*pow(1.-cosine,5.);
      vec2 wobble = (rnd-.5)*.006 + micro*.004;
      vec2 muv = vec2(screen.x,1.-screen.y)+wobble;
      vec3 mirrored = textureLod(mirrorMap,muv,1.6).rgb*.6+textureLod(mirrorMap,muv,3.2).rgb*.4;
      outgoingLight = mix(outgoingLight,mirrored,mirrorOn*face*polish*min(.62,fres*1.5+.03));
    `,
    normal:`
      vec2 lip = sign(dist)*smoothstep(vec2(0.),vec2(.001),abs(dist))
        *(1.-smoothstep(halfGap,halfGap+.002,abs(dist)))*(.001/max(aa,vec2(.001)));
      vec3 slope = vec3(mix(lip,lip.yx,vertical),0.);
      ${wall ? 'if (abs(worldN.x)>.5) slope=slope.zyx;' : 'slope=slope.xzy;'}
      normal = normalize(normal - mat3(viewMatrix)*slope*.62 + vec3(micro*.026,0.,0.));
    `,
  })
}
