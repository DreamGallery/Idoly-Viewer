Shader "Replay/LiveBeam" {
 SubShader {
  Tags { "Queue"="Transparent+5" "RenderType"="Transparent" }
  Pass {
   Cull Off ZWrite Off ZTest LEqual
   Blend One One
   ColorMask RGB
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert
   #pragma fragment frag
   #include "UnityCG.cginc"
   struct Input {
      float4 vertex : POSITION;
      float3 normal : NORMAL;
      float2 uv : TEXCOORD0;
      float4 color : COLOR;
   };
   struct Varying {
      float4 position : SV_POSITION;
      float3 normal : TEXCOORD0;
      float3 toCamera : TEXCOORD1;
      float3 coords : TEXCOORD2;
      float3 color : TEXCOORD3;
   };
   Varying vert(Input v) {
      Varying o;
      float3 view = UnityObjectToViewPos(v.vertex.xyz);
      o.coords = float3(v.uv, 0);
      if (v.uv.x > 1.5) {
         o.coords = float3((v.uv - float2(2,0))*2-1, 1);
         view.xy += o.coords.xy * .45;
      }
      o.position = mul(UNITY_MATRIX_P, float4(view,1));
      o.toCamera = _WorldSpaceCameraPos - mul(unity_ObjectToWorld,v.vertex).xyz;
      o.normal = UnityObjectToWorldNormal(v.normal);
      o.color = v.color.rgb;
      return o;
   }
   float4 frag(Varying i) : SV_Target {
      float3 ray = normalize(i.toCamera);
      float facing = dot(ray,normalize(i.normal));
      float scatter;
      if (i.coords.z > .5) {
         float d = dot(i.coords.xy, i.coords.xy);
         scatter = (3.2 * exp2(-64*d) + .45 * exp2(-7*d)) * saturate(facing);
      } else {
         float depth = saturate((i.coords.x-i.coords.y)/max(1e-3,1-i.coords.y));
         scatter = saturate(1.5*abs(facing)) * (1-depth)*(1-depth) * saturate(length(i.toCamera)*2);
      }
      return float4(i.color * scatter, 0);
   }
   ENDCG
  }
 }
}
