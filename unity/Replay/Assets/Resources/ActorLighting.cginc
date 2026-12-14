#include "UnityCG.cginc"

// The source maps store albedo and shade in sRGB. Definition and vertex colors
// are data, so keep those channels untouched by the color conversion.
sampler2D _ReflectionSphereMap, _BaseMap, _ShadeMap, _DefMap, _LayerMap, _EmissionMap;
float4 _BaseColor, _MultiplyColor, _MultiplyOutlineColor, _EmissionColor;
float4 _LayerWeight, _SpecularThreshold;
float _Cutoff, _Layer, _SpecularAdd, _HighLightLevel, _Opacity, _AlphaControl;
samplerCUBE _EyeCube, _ActorCube;
sampler3D _DitherMaskLOD;
float3 _EyeReflection, _ActorReflection;
float _Reflection, _HighlightOffsetY;
float4 _MatCapMainLight, _MatCapParam, _MatCapRimColor;
float3 _MatCapLightColor, _MatCapRimLight, _ShadeMultiplyColor, _HeadForward, _HeadUp;

#if defined(REPLAY_ACTOR_SHADOWS)
UNITY_DECLARE_SHADOWMAP(_ActorShadowmapTexture);
float4x4 _WorldToActorShadow;
float3 _ActorShadowFilter;
float2 _ActorShadowParams;
float _ReceiveActorShadow;

float actorVisibility(float3 p) {
    if (_ReceiveActorShadow == 0) return 1;
    float3 uv=mul(_WorldToActorShadow,float4(p,1)).xyz;
    if (uv.z<=0 || uv.z>=1) return 1;
    float3 d=float3(_ActorShadowFilter.x, -_ActorShadowFilter.x, 0);
    float v=UNITY_SAMPLE_SHADOW(_ActorShadowmapTexture,uv+d.xxz)
           +UNITY_SAMPLE_SHADOW(_ActorShadowmapTexture,uv+d.xyz)
           +UNITY_SAMPLE_SHADOW(_ActorShadowmapTexture,uv+d.yxz)
           +UNITY_SAMPLE_SHADOW(_ActorShadowmapTexture,uv+d.yyz);
    float3 delta=p-_WorldSpaceCameraPos;
    float fade=saturate(dot(delta,delta)*_ActorShadowFilter.y+_ActorShadowFilter.z);
    return lerp(.25*v,1,fade*fade);
}
#endif

#if defined(CONCERT_LIGHTS)
float4 _ConcertOrigins[4], _ConcertAxes[4], _ConcertColors[4], _ConcertFalloff[4];
float _ConcertGI, _ConcertAdditiveScale;
#endif

struct ActorVertex {
    float4 pos : SV_POSITION;
    float4 uv : TEXCOORD0;
    float3 world : TEXCOORD1;
    float3 normal : TEXCOORD2;
    float3 viewDir : TEXCOORD3;
    #if defined(CONCERT_LIGHTS)
    float3 indirect : TEXCOORD4;
    #endif
};
ActorVertex actorVertex(appdata_full v) {
    ActorVertex o;
    o.pos = UnityObjectToClipPos(v.vertex);
    o.uv = float4(v.texcoord.xy, v.texcoord1.xy * .5);
    if (_Layer == 2) o.uv.y += _HighlightOffsetY;
    o.world = mul(unity_ObjectToWorld, v.vertex).xyz;
    o.viewDir = normalize(_WorldSpaceCameraPos - o.world);
    o.normal = UnityObjectToWorldNormal(v.normal);
    #if defined(CONCERT_LIGHTS)
    o.indirect = max(0,ShadeSH9(float4(normalize(o.normal),1))) * _ConcertGI;
    #endif
    return o;
}

void fadeClip(float2 pos) {
    // ADV uses the engine's 4x4 coverage mask in both surface and outline passes.
    if (_Opacity < 1) {
        float coverage = tex3D(_DitherMaskLOD, float3(pos * .25, saturate(_Opacity) * .9375)).a;
        clip(coverage - .01);
    }
}

float3 viewNormal(float3 n, float3 v) {
    float3 x = cross(v, UNITY_MATRIX_V[1].xyz);
    return float3(dot(x,n), dot(cross(x,v),n), dot(v,n));
}

float specular(float3 n, float3 v, float3 l, float gloss) {
    float3 h = normalize(v + l);
    float nh = saturate(dot(n,h)), lh = saturate(dot(l,h));
    float rough = (1-gloss)*(1-gloss);
    float rough2 = rough*rough;
    float d = nh*nh*(rough2-1) + 1.00001;
    float spec = rough2 / (max(lh*lh,.1)*d*d*(4*rough+2));
    return .04*saturate(dot(n,l))*clamp(spec-.000061035,0,100);
}

void applyLayer(float2 uv, float weight, inout float3 base, inout float3 shade, inout float4 def) {
    float4 overlay = tex2Dbias(_LayerMap, float4(uv,0,-2));
    float alpha = overlay.a*weight;
    base = lerp(base,overlay.rgb,alpha);
    shade = lerp(shade,overlay.rgb,alpha);
    def = lerp(def,tex2D(_LayerMap,uv+float2(.5,0)),alpha);
}

// Facial decals store half-intensity sRGB. Doubling in encoded space
// can exceed white, so keep the transfer function continuous past 1.
float3 decalColor(float3 c) {
    float3 srgb = (c <= .0031308) ? 12.92*c : 1.055*pow(max(c,0),1.0/2.4)-.055;
    srgb *= 2;
    return (srgb <= .04045) ? srgb/12.92 : pow((srgb+.055)/1.055,2.4);
}

float4 surface(ActorVertex i, bool hairCover, float facing) {
    fadeClip(i.pos.xy);
    float4 uv = float4(i.uv.xy,0,-1);
    float4 base = tex2Dbias(_BaseMap,uv);
    float4 shade = tex2Dbias(_ShadeMap,uv);
    float4 def = tex2Dbias(_DefMap,uv);
    float3 emission = tex2D(_EmissionMap,i.uv.xy).rgb*_EmissionColor.rgb;
    clip(base.a - _Cutoff);
    bool iris = _Layer == 1, glow = _Layer == 2, hair = _Layer == 3;
    bool rouge = _Layer == 4, decal = _Layer == 5;
    if (rouge || decal) base.rgb = decalColor(base.rgb);
    if (_LayerWeight.x > 0) applyLayer(i.uv.zw+float2(0,.5),_LayerWeight.x,base.rgb,shade.rgb,def);
    if (_LayerWeight.y > 0) applyLayer(i.uv.zw,_LayerWeight.y,base.rgb,shade.rgb,def);
    float3 n = normalize(i.normal), v = normalize(_WorldSpaceCameraPos - i.world);
    if (_Layer == 7 && facing < 0) n = -n;
    // MatCap interpolates unit vertex directions. Cubemap reflections
    // instead use the world position of this fragment.
    float3 look = normalize(i.viewDir);
    float3 m = viewNormal(n,look);
    float3 l = _MatCapMainLight.xyz, view = float3(0,0,1);
    float d = dot(lerp(m,n,_MatCapMainLight.w),l);
    float t = _MatCapParam.x - (2*def.r - 1);
    float w = _MatCapParam.y*shade.a + .0004882;
    float lit = saturate(smoothstep(t-w,t+w,d) + _MatCapParam.z);
    float visibility = 1;
    #if defined(REPLAY_ACTOR_SHADOWS)
        visibility = actorVisibility(i.world);
        // The material mask affects diffuse shading only. Specular uses raw visibility.
        float masked = visibility + _ActorShadowParams.y * max(2*def.r-1,0);
        lit = min(lit,lerp(1,masked,_ActorShadowParams.x));
    #endif
    float3 color = lerp(shade.rgb*_ShadeMultiplyColor,base.rgb,lit);
    if (glow) {
        color = base.rgb*base.a*_HighLightLevel;
        def = tex2D(_DefMap,i.uv.xy);
    }
    color *= _BaseColor.rgb*_MultiplyColor.rgb;
    // FaceParts (brows, lids and lip edges) skip the rim channel.
    float rim = _Layer == 6 ? 0 : def.b * pow(saturate(1-dot(m,_MatCapRimLight)),_MatCapParam.w);
    color += rim*(_MatCapRimColor.rgb*_MultiplyColor.rgb - (1-_MatCapRimColor.a)*color);
    float3 lightColor = _MatCapLightColor;
    #if defined(CONCERT_LIGHTS)
    float3 extraSpec = 0;
    lightColor += i.indirect;
    // EyeHighLight accumulates both directional and spot energy before the
    // base highlight clamp. Only the other actor passes scale additional lights.
    [unroll] for (int j=0;j<4;j++) {
        float4 source = _ConcertOrigins[j], falloff = _ConcertFalloff[j];
        float3 delta = source.xyz - i.world * source.w;
        float d2 = max(dot(delta,delta),.0000610351562);
        float3 ray = delta * rsqrt(d2);
        float dist = d2 * falloff.x;
        float cone = saturate(dot(_ConcertAxes[j].xyz,ray)*falloff.z + falloff.w);
        float attenuation = max(0,1-dist*dist)*cone;
        float3 energy = _ConcertColors[j].rgb * (attenuation*attenuation/d2);
        if (!glow) energy *= _ConcertAdditiveScale;
        float halfLambert = .5+.5*saturate(dot(n,ray));
        float ramp = smoothstep(_MatCapParam.x-w,_MatCapParam.x+w,2.3561945*halfLambert*halfLambert);
        lightColor += energy * (glow ? 1 : source.w*saturate(ramp+_MatCapParam.z));
        if (hair && !hairCover) {
            float nh = saturate(dot(n,normalize(ray+v)));
            float2 edge = _SpecularThreshold.xy;
            extraSpec += min(1,energy*smoothstep(edge.x-edge.y,edge.x+edge.y,nh*nh*nh*nh));
        } else extraSpec += energy * specular(n,glow ? look : v,ray,glow?def.g:saturate(def.g+_SpecularAdd));
    }
    #endif
    color *= glow ? min(1,lightColor) : lightColor;

    float3 sheen;
    if (hair && !hairCover) {
        float nh = saturate(dot(m,normalize(view+l)));
        float2 edge = _SpecularThreshold.xy;
        float stripe = smoothstep(edge.x-edge.y,edge.x+edge.y,nh*nh*nh*nh);
        sheen = min(1,stripe*visibility*_MatCapLightColor);
    } else {
        float gloss = glow ? def.g : saturate(def.g + _SpecularAdd);
        sheen = specular(glow ? n : m, glow ? look : view, l, gloss)*visibility*_MatCapLightColor;
        if (glow) {
            float4 sphere = tex2D(_ReflectionSphereMap,m.xy*.5+.5);
            sheen += sphere.rgb*pow(sphere.a,2.2)*34.49*lightColor;
        }
        if (_Reflection > 0) {
            float r = 1-gloss;
            float4 ray = float4(reflect(-v,n),6*r*(1.7-.7*r));
            float3 reflectance = iris ? texCUBElod(_EyeCube,ray).rgb*_EyeReflection :
                                        texCUBElod(_ActorCube,ray).rgb*_ActorReflection;
            sheen += reflectance*lightColor;
        }
    }
    #if defined(CONCERT_LIGHTS)
    sheen += extraSpec;
    #endif
    sheen = clamp(sheen*def.a + emission,0,100)*_MultiplyColor.rgb;
    color += (hair || iris) ? 1.5*color*sheen : sheen;
    float alpha = (iris || decal || rouge) ? base.a : 1;
    if (rouge) alpha *= _AlphaControl;
    if (hairCover) {
        float side = saturate((.75-dot(_HeadForward,look))*2);
        float pitch = saturate((abs(dot(_HeadUp,look))-.4)*4);
        alpha = 1-base.a*(1-max(side,pitch));
    }
    // Pre-multiply before blending with the face, then encode the final frame once.
    return float4(color*alpha,glow ? 0 : alpha);
}
float4 actorFragment(ActorVertex i, float facing : VFACE) : SV_Target {
    return surface(i,false,facing);
}
