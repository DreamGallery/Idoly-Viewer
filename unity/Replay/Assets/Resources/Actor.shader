Shader "Replay/Actor" {
 Properties {
   [HideInInspector] _MultiplyColor("Actor tint", Color) = (1,1,1,1)
   _BaseMap("Base", 2D) = "white" {}
   _ShadeMap("Shade", 2D) = "white" {}
   _DefMap("Definition", 2D) = "gray" {}
   _ReflectionSphereMap("Eye reflections", 2D) = "black" {}
   _LayerMap("Layers", 2D) = "black" {}
   _EmissionMap("Emission", 2D) = "black" {}
   _Cull("Culling", Float) = 2
   _Dst("Destination", Float) = 0
   _ZWrite("Depth write", Float) = 1
   [HideInInspector] _ColorMask("Color write mask", Float) = 15
   _StencilRef("Stencil reference", Float) = 0
   _StencilComp("Stencil compare", Float) = 8
   _StencilPass("Stencil write", Float) = 0
 }
 SubShader {
  Pass {
   Name "SURFACE"
   Cull [_Cull]
   Blend One [_Dst]
   ColorMask [_ColorMask]
   ZWrite [_ZWrite]
   Stencil { Ref [_StencilRef] Comp [_StencilComp] Pass [_StencilPass] }
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex actorVertex
   #pragma multi_compile __ REPLAY_ACTOR_SHADOWS
   #pragma multi_compile __ CONCERT_LIGHTS
   #pragma fragment actorFragment
   #include "ActorLighting.cginc"
   ENDCG
  }
  Pass {
   Name "ACTORDEPTH"
   Tags { "LightMode"="ShadowCaster" }
   ColorMask 0
   Cull [_Cull]
   ZWrite On
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex caster
   #pragma fragment depth
   #include "UnityCG.cginc"
   float4x4 _ActorLightVP;
   float4 _ActorLight;
   sampler2D _BaseMap;
   float _Layer;
   struct CasterVertex { float4 pos : SV_POSITION; float2 uv : TEXCOORD0; };
   CasterVertex caster(appdata_base v) {
       CasterVertex o;
       float3 p=mul(unity_ObjectToWorld,v.vertex).xyz;
       float3 n=UnityObjectToWorldNormal(v.normal);
       float3 l=_ActorLight.xyz;
       float grazing=1-saturate(dot(l,n));
       p-=_ActorLight.w*(5*l+1.25*grazing*n);
       o.pos=mul(_ActorLightVP,float4(p,1));
       #if defined(UNITY_REVERSED_Z)
           o.pos.z=min(o.pos.z,UNITY_NEAR_CLIP_VALUE);
       #else
           o.pos.z=max(o.pos.z,UNITY_NEAR_CLIP_VALUE);
       #endif
       o.uv=v.texcoord.xy;
       return o;
   }
   float4 depth(CasterVertex i) : SV_Target {
       if (_Layer == 7) clip(tex2D(_BaseMap,i.uv).a-.33);
       return 0;
   }
   ENDCG
  }
 }
}
