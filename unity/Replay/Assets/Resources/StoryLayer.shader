Shader "Replay/StoryLayer" {
 Properties { _MainTex("Layer",2D)="white" {} }
 SubShader {
  Cull Off ZWrite Off ZTest Always
  CGINCLUDE
  #include "UnityCG.cginc"
  sampler2D _MainTex;
  float4 _Layout, _Rect, _Tint;
  float _Angle;
  float4 frag(v2f_img i) : SV_Target {
      float s=sin(_Angle),c=cos(_Angle);
      float2 p=i.uv-.5-_Layout.xy;
      float2 uv=mul(float2x2(c,s,-s,c),p)/_Layout.zw+.5;
      clip(min(uv,1-uv));
      return tex2D(_MainTex,_Rect.xy+uv*_Rect.zw)*_Tint;
  }
  ENDCG
  Pass {
   Blend SrcAlpha OneMinusSrcAlpha
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment frag
   ENDCG
  }
  Pass {
   Blend SrcAlpha One
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment frag
   ENDCG
  }
 }
}
