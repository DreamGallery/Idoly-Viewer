Shader "Replay/Panorama" {
 Properties { _Sky("Sky",2D) = "black" {} }
 SubShader {
  Tags { "Queue"="Background" }
  Pass {
   ZWrite Off ZTest Always Cull Off
   CGPROGRAM
   #pragma vertex vert
   #pragma fragment frag
   #include "UnityCG.cginc"
   sampler2D _Sky;
   float3 _SkyTint;
   float _Rotation, _Exposure;
   struct V { float4 pos: SV_POSITION; float3 ray: TEXCOORD0; };
   V vert(appdata_base v) {
      V o;
      o.pos = float4(v.vertex.xy*2,0,1);
      float2 xy = o.pos.xy / float2(unity_CameraProjection._m00,unity_CameraProjection._m11);
      o.ray = mul((float3x3)unity_CameraToWorld,float3(xy,-1));
      return o;
   }
   float4 frag(V i) : SV_Target {
      float3 d = normalize(i.ray);
      float2 uv = float2(frac(.5 - atan2(d.z,d.x)/(2*UNITY_PI) + _Rotation),1-acos(d.y)/UNITY_PI);
      float4 c = tex2D(_Sky,uv);
      float3 hdr = c.rgb*34.49324*pow(c.a,2.2);
      return float4(hdr*_SkyTint*_Exposure,1);
   }
   ENDCG
  }
 }
}
