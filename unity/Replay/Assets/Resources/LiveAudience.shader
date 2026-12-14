Shader "Replay/LiveAudience" {
 Properties { _Motion("Stick animation", 2D) = "black" {} }
 SubShader {
  Tags { "Queue"="Transparent+4" "RenderType"="Transparent" }
  Pass {
   Cull Off ZWrite Off ZTest LEqual
   Blend One One
   ColorMask RGB
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert
   #pragma fragment frag
   #include "UnityCG.cginc"
   sampler2D _Motion;
   float4 _Clip, _Tint;
   float _Seconds;
   struct Input { float4 vertex : POSITION; float4 data : TEXCOORD0; };
   struct Varying { float4 pos : SV_POSITION; float3 coords : TEXCOORD0; };
   float3 readStick(float column, float2 rows, float blend) {
      float u = (column + .5)/64;
      float3 a = tex2Dlod(_Motion, float4(u, rows.x, 0, 0)).xyz;
      float3 b = tex2Dlod(_Motion, float4(u, rows.y, 0, 0)).xyz;
      return lerp(a,b,blend);
   }
   Varying vert(Input v) {
      Varying o;
      float phase = frac((_Seconds - v.data.z) * _Clip.z / _Clip.y) * _Clip.y;
      float first = floor(phase);
      float2 rows = (float2(first, first+1 >= _Clip.y ? 0 : first+1) + _Clip.x + .5) * _Clip.w;
      float3 tip = readStick(v.data.x, rows, frac(phase));
      float3 basePoint = readStick(v.data.x + 4, rows, frac(phase));
      float3 a = UnityObjectToViewPos(v.vertex.xyz + tip);
      float3 b = UnityObjectToViewPos(v.vertex.xyz + basePoint);
      float2 dir = a.xy - b.xy;
      dir *= rsqrt(max(dot(dir,dir),1e-8));
      float2 corner = float2(frac(v.data.y*.5)*4-1, 1-2*floor(v.data.y*.5));
      float3 view = lerp(a,b,floor(v.data.y*.5));
      float pixel = abs(view.z)*2 / max(_ScreenParams.y * UNITY_MATRIX_P._m11,1);
      float width = max(.024, .8*pixel);
      view.xy += float2(-dir.y,dir.x) * corner.x * width;
      o.pos = mul(UNITY_MATRIX_P, float4(view,1));
      o.coords = float3(corner, v.data.w * .024 / width);
      return o;
   }
   float4 frag(Varying i) : SV_Target {
      float falloff = saturate(1 - i.coords.x*i.coords.x);
      return float4(_Tint.rgb * (i.coords.z * falloff * (.9 + .6 * i.coords.y)), 0);
   }
   ENDCG
  }
 }
}
