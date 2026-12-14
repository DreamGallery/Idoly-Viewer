Shader "Replay/ActorOutline" {
 Properties {
   [HideInInspector] _MultiplyOutlineColor("Outline tint", Color) = (1,1,1,1)
 }
 SubShader {
  Pass {
   Name "OUTLINE"
   Cull Front
   ZWrite On
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex edgeVertex
   #pragma fragment edgeFragment
   #include "ActorLighting.cginc"
   float4 _OutlineParam;
   float3 _OutlineFillColor;
   struct Edge { float4 pos : SV_POSITION; float3 color : COLOR; };
   Edge edgeVertex(appdata_full v) {
       Edge o;
       float dist = length(mul(unity_ObjectToWorld,v.vertex).xyz - _WorldSpaceCameraPos);
       float scale = saturate(dist * _OutlineParam.z * _OutlineParam.w);
       float width = .01 * lerp(_OutlineParam.x,_OutlineParam.y,scale);
       v.vertex.xyz += width * v.normal * v.color.a;
       o.pos = UnityObjectToClipPos(v.vertex);
       o.color = v.color.rgb * _MultiplyOutlineColor.rgb * min(_MatCapLightColor + _OutlineFillColor,1);
       return o;
   }
   float4 edgeFragment(Edge i) : SV_Target {
       fadeClip(i.pos.xy);
       return float4(i.color,1);
   }
   ENDCG
  }
 }
}
