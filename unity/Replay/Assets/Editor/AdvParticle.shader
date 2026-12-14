Shader "Replay/AdvParticle" {
 Properties {
  _BaseMap ("Texture", 2D) = "white" {}
  _DistortionTex ("Distortion", 2D) = "gray" {}
  _CrunchTex ("Dissolve", 2D) = "white" {}
  _Tint ("Tint", Vector) = (1,1,1,1)
  _CrunchParams ("Dissolve controls", Vector) = (1,0,0,0)
  _Flags ("Premultiply, alpha, dissolve, distortion", Vector) = (0,0,0,0)
  _Mode ("UV offset, facing, exponent, distortion", Vector) = (0,0,1,1)
  _SrcBlend ("Source", Float) = 5
  _DstBlend ("Destination", Float) = 10
  _Cull ("Cull", Float) = 0
  _ZWrite ("ZWrite", Float) = 0
  _ZTest ("ZTest", Float) = 4
  _ColorMask ("ColorMask", Float) = 15
  _OffsetFactor ("Factor", Float) = 0
  _OffsetUnits ("Units", Float) = 0
 }
 SubShader {
  Tags { "Queue"="Transparent" "RenderType"="Transparent" "IgnoreProjector"="True" }
  Pass {
   Blend [_SrcBlend] [_DstBlend]
   ZWrite [_ZWrite] ZTest [_ZTest] Cull [_Cull] ColorMask [_ColorMask]
   Offset [_OffsetFactor], [_OffsetUnits]
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert
   #pragma fragment frag
   #include "UnityCG.cginc"
   sampler2D _BaseMap, _CrunchTex, _DistortionTex;
   float4 _BaseMap_ST, _DistortionTex_ST, _Flags, _Mode, _CrunchParams, _Tint;
   struct Input {float4 pos:POSITION;float3 normal:NORMAL;float4 color:COLOR;float4 uv:TEXCOORD0;float2 extra:TEXCOORD1;};
   struct Varying {float4 pos:SV_POSITION;float4 color:COLOR;float4 uv:TEXCOORD0;};
   Varying vert(Input v){
    Varying o;
    o.pos = UnityObjectToClipPos(v.pos);
    o.color = v.color;
    o.uv = float4(TRANSFORM_TEX(v.uv.xy,_BaseMap) + _Mode.x*v.extra,v.uv.zw);
    if(_Mode.y!=0) {
     float3 normal = UnityObjectToWorldNormal(v.normal);
     float3 direction = normalize(UnityWorldSpaceViewDir(mul(unity_ObjectToWorld, v.pos).xyz));
     float facing = saturate(abs(dot(normal,direction)));
     o.color.a *= saturate(pow(_Mode.y<0?1-facing:facing, _Mode.z));
    }
    return o;
   }
   half4 frag(Varying v):SV_Target {
    float2 uv = v.uv.xy;
    if(_Flags.w>0){
     half4 sampleD=tex2D(_DistortionTex,TRANSFORM_TEX(uv,_DistortionTex));
     uv+=(sampleD.xy*2-1)*(_Mode.w*v.uv.z*sampleD.a);
    }
    if(_Flags.z>0){
     half center=v.uv.w+_CrunchParams.y;
     v.color.a*=smoothstep(center-_CrunchParams.x,center+_CrunchParams.x,tex2D(_CrunchTex,uv).a);
    }
    half4 c=tex2D(_BaseMap,uv);
    if(_Flags.y>0)c=c.aaaa;
    c*=v.color*_Tint;
    if(_Flags.x>0)c.rgb*=c.a;
    return c;
   }
   ENDCG
  }
 }
}
